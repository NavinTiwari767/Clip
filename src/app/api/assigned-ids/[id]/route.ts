import { NextRequest, NextResponse } from 'next/server';
import { pool } from '@/lib/db';
import { getSession } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function PUT(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const session = await getSession();
    if (session?.role !== 'admin') {
      return NextResponse.json({ error: 'Permission denied: Only Admin can edit assigned IDs' }, { status: 403 });
    }

    const body = await request.json();

    // Support toggling is_active (Mark Completed / Reactivate)
    if (typeof body.is_active === 'boolean' && body.id_value === undefined) {
      const res = await pool.query(
        `UPDATE assigned_ids
         SET is_active = $1,
             deactivated_at = CASE WHEN $1 = false THEN now() ELSE NULL END
         WHERE id = $2
         RETURNING *;`,
        [body.is_active, params.id]
      );
      if (res.rowCount === 0) {
        return NextResponse.json({ error: 'Assigned ID not found' }, { status: 404 });
      }
      return NextResponse.json({ assigned_id: res.rows[0] });
    }

    const cleanId = (body.id_value || '').trim();
    if (!cleanId) {
      return NextResponse.json({ error: 'ID value cannot be empty' }, { status: 400 });
    }

    const res = await pool.query(
      `UPDATE assigned_ids 
       SET id_value = $1,
           notes = $2,
           is_active = COALESCE($3, is_active),
           deactivated_at = CASE
             WHEN $3 = false THEN COALESCE(deactivated_at, now())
             WHEN $3 = true THEN NULL
             ELSE deactivated_at
           END
       WHERE id = $4
       RETURNING *;`,
      [
        cleanId,
        body.notes !== undefined ? (body.notes?.trim() || null) : null,
        typeof body.is_active === 'boolean' ? body.is_active : null,
        params.id,
      ]
    );

    return NextResponse.json({ assigned_id: res.rows[0] });
  } catch (err: any) {
    if (err.code === '23505') {
      return NextResponse.json({ error: 'This ID value already exists for this person' }, { status: 400 });
    }
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const session = await getSession();
    if (session?.role !== 'admin') {
      return NextResponse.json({ error: 'Permission denied: Only Admin can delete assigned IDs' }, { status: 403 });
    }

    await pool.query('DELETE FROM assigned_ids WHERE id = $1', [params.id]);
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
