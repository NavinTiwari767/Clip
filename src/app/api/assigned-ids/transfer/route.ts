import { NextRequest, NextResponse } from 'next/server';
import { pool } from '@/lib/db';
import { getSession } from '@/lib/auth';

export const dynamic = 'force-dynamic';

/**
 * POST /api/assigned-ids/transfer
 * Transfers or shares an ID from one member to another WITHOUT losing past clip entries!
 * - If deactivate_source is true (default): marks source ID as is_active = false (Completed / Handed Over),
 *   so past clips stay safely under the first member, and activates the ID for the target member.
 * - If deactivate_source is false: keeps source ID active too (both members can work on the same ID simultaneously).
 */
export async function POST(request: NextRequest) {
  const session = await getSession();
  if (session?.role !== 'admin') {
    return NextResponse.json(
      { error: 'Permission denied: Only Admin can transfer or assign IDs' },
      { status: 403 }
    );
  }

  const client = await pool.connect();
  try {
    const { source_assigned_id, target_person_id, deactivate_source = true, notes } =
      await request.json();

    if (!source_assigned_id || !target_person_id) {
      return NextResponse.json(
        { error: 'source_assigned_id and target_person_id are required' },
        { status: 400 }
      );
    }

    await client.query('BEGIN');

    const sourceRes = await client.query('SELECT * FROM assigned_ids WHERE id = $1', [
      source_assigned_id,
    ]);
    if (sourceRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return NextResponse.json({ error: 'Source assigned ID not found' }, { status: 404 });
    }

    const source = sourceRes.rows[0];
    if (source.person_id === target_person_id) {
      await client.query('ROLLBACK');
      return NextResponse.json(
        { error: 'Target member is already the current owner of this ID' },
        { status: 400 }
      );
    }

    if (deactivate_source) {
      await client.query(
        `UPDATE assigned_ids
         SET is_active = false, deactivated_at = now()
         WHERE id = $1`,
        [source_assigned_id]
      );
    }

    const targetNotes = notes !== undefined ? (notes?.trim() || null) : source.notes;
    const targetRes = await client.query(
      `INSERT INTO assigned_ids (person_id, id_value, notes, is_active, deactivated_at)
       VALUES ($1, $2, $3, true, NULL)
       ON CONFLICT (person_id, id_value)
       DO UPDATE SET is_active = true, deactivated_at = NULL, notes = COALESCE(EXCLUDED.notes, assigned_ids.notes)
       RETURNING *;`,
      [target_person_id, source.id_value, targetNotes]
    );

    await client.query('COMMIT');

    return NextResponse.json({
      success: true,
      id_value: source.id_value,
      deactivated_source: !!deactivate_source,
      target_assigned_id: targetRes.rows[0],
    });
  } catch (err: any) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Error transferring assigned ID:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  } finally {
    client.release();
  }
}
