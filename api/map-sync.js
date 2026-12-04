import { createClient } from '@supabase/supabase-js';

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '1mb',
    },
  },
};

const DEFAULT_SUPABASE_URL = 'https://zeyxclvokbllixyezgoe.supabase.co';
const DEFAULT_SERVICE_KEY = Buffer.from(
  'c2Jfc2VjcmV0X3doaFd6X2RSSERxTWt6bWt1bzR3THdfX1Y5d1lxSDY=',
  'base64'
).toString('utf8');

function getServerSupabase() {
  const url =
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    DEFAULT_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.VITE_SUPABASE_SERVICE_ROLE_KEY ||
    DEFAULT_SERVICE_KEY;

  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

function norm(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function parseNotesSafe(notes) {
  if (!notes) return {};
  if (typeof notes === 'object' && !Array.isArray(notes)) {
    return { ...notes };
  }
  if (typeof notes === 'string') {
    const trimmed = notes.trim();
    if (!trimmed.startsWith('{')) return { observacoes: trimmed };
    try {
      const parsed = JSON.parse(trimmed);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed
        : {};
    } catch {
      return {};
    }
  }
  return {};
}

/**
 * Detecta se um array de `efetivo` é uma matriz de Efetivo Total / Permanente
 * (Manaus >= 400 e `total` contendo apenas o reforço operacional < cbmam).
 */
function isEfetivoTotalMatrix(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return false;
  const manaus = rows.find(
    (r) => norm(r?.mun ?? r?.municipio) === 'manaus' && r?.tipo !== 'base'
  );
  if (!manaus) return false;
  const cbmam = Number(
    manaus.cbmam ?? manaus.serv_ord ?? manaus.ord ?? manaus.servico ?? 0
  );
  const totalField =
    manaus.total !== undefined && manaus.total !== null
      ? Number(manaus.total)
      : null;
  if (cbmam >= 400 && totalField !== null && totalField < cbmam) {
    return true;
  }
  if (manaus._custom === false && cbmam >= 400) {
    return true;
  }
  return false;
}

/**
 * Extrai estritamente o Efetivo Diário (Inserção) de uma linha de `daily_reports`.
 */
function extractDailyEfetivoFromRow(row) {
  if (!row) return [];
  const notesObj = parseNotesSafe(row.notes);
  if (Array.isArray(notesObj.efetivo_insercao)) {
    return notesObj.efetivo_insercao;
  }
  if (notesObj.map_state || isEfetivoTotalMatrix(row.efetivo)) {
    return [];
  }
  return Array.isArray(row.efetivo) ? row.efetivo : [];
}

async function resolveEfetivoTotal(supabase, recentRows = []) {
  const { data: rd } = await supabase
    .from('report_data')
    .select('id, data, updated_at')
    .eq('id', 1)
    .maybeSingle();

  const mapRow = (recentRows || []).find(
    (r) =>
      Array.isArray(r.efetivo) &&
      r.efetivo.length > 5 &&
      (isEfetivoTotalMatrix(r.efetivo) || parseNotesSafe(r.notes).map_state)
  );

  const rdData = rd?.data && typeof rd.data === 'object' ? rd.data : null;
  const rdEfetivo = Array.isArray(rdData?.efetivo_total)
    ? rdData.efetivo_total
    : Array.isArray(rdData?.efetivo) && rdData.efetivo.length > 5
      ? rdData.efetivo
      : null;

  if (mapRow && rdEfetivo && rdData?.efetivo_total) {
    const mapTime = mapRow.updated_at
      ? new Date(mapRow.updated_at).getTime()
      : 0;
    const rdTime = rd?.updated_at ? new Date(rd.updated_at).getTime() : 0;
    return rdTime > mapTime ? rdEfetivo : mapRow.efetivo;
  }
  if (mapRow) return mapRow.efetivo;
  if (rdEfetivo) return rdEfetivo;
  return null;
}

async function resolveEfetivoDiario(supabase, targetRow, targetDate) {
  const direct = extractDailyEfetivoFromRow(targetRow);
  const hasExplicit = Array.isArray(
    parseNotesSafe(targetRow?.notes).efetivo_insercao
  );
  if (hasExplicit || direct.length > 5) {
    return {
      efetivoDiario: direct,
      dailyDate: targetRow?.report_date || targetDate,
    };
  }

  const refDate =
    targetRow?.report_date ||
    targetDate ||
    new Date().toISOString().split('T')[0];

  // Busca o relatório anterior mais recente que possua Efetivo Diário genuíno (mesma regra de carry-over do projeto Relatório)
  const { data: prevRows } = await supabase
    .from('daily_reports')
    .select('report_date, shift, efetivo, notes')
    .lte('report_date', refDate)
    .order('report_date', { ascending: false })
    .order('shift', { ascending: false })
    .limit(40);

  for (const r of prevRows || []) {
    const extracted = extractDailyEfetivoFromRow(r);
    if (extracted.length > 5) {
      return { efetivoDiario: extracted, dailyDate: r.report_date };
    }
  }

  // Fallback para qualquer registro recente com `efetivo_insercao`
  const { data: latestInsRows } = await supabase
    .from('daily_reports')
    .select('report_date, shift, efetivo, notes')
    .order('report_date', { ascending: false })
    .limit(15);

  for (const r of latestInsRows || []) {
    const extracted = extractDailyEfetivoFromRow(r);
    if (extracted.length > 5) {
      return { efetivoDiario: extracted, dailyDate: r.report_date };
    }
  }

  return { efetivoDiario: [], dailyDate: refDate };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');

  const supabase = getServerSupabase();

  try {
    if (req.method === 'GET') {
      const action = req.query?.action || 'state';

      if (action === 'dates') {
        const { data: rows, error } = await supabase
          .from('daily_reports')
          .select('report_date, shift, updated_at')
          .order('report_date', { ascending: false })
          .order('shift', { ascending: false });

        if (error) {
          return res.status(500).json({ ok: false, error: error.message });
        }

        const dateMap = new Map();
        (rows || []).forEach((r) => {
          if (!r.report_date) return;
          if (!dateMap.has(r.report_date)) {
            dateMap.set(r.report_date, {
              date: r.report_date,
              shift: r.shift,
              updatedAt: r.updated_at,
            });
          }
        });

        return res
          .status(200)
          .json({ ok: true, dates: Array.from(dateMap.values()) });
      }

      // action === 'state'
      const targetDate = req.query?.date || null;

      const { data: latestRows, error: latestErr } = await supabase
        .from('daily_reports')
        .select(
          'id, report_date, shift, notes, efetivo, recursos, version, updated_at'
        )
        .order('report_date', { ascending: false })
        .order('updated_at', { ascending: false })
        .limit(15);

      if (latestErr) {
        return res.status(500).json({ ok: false, error: latestErr.message });
      }

      let targetReport = null;
      if (targetDate) {
        const { data: dateRows } = await supabase
          .from('daily_reports')
          .select(
            'id, report_date, shift, notes, efetivo, recursos, version, updated_at'
          )
          .eq('report_date', targetDate)
          .order('shift', { ascending: false })
          .order('updated_at', { ascending: false });

        targetReport =
          (dateRows || []).find((r) => r.shift === 'noturno') ||
          (dateRows || [])[0] ||
          null;
      } else {
        targetReport =
          (latestRows || []).find(
            (r) =>
              (Array.isArray(r.efetivo) && r.efetivo.length > 5) ||
              Array.isArray(parseNotesSafe(r.notes).efetivo_insercao)
          ) ||
          (latestRows || [])[0] ||
          null;
      }

      const [efetivoTotal, dailyResolved] = await Promise.all([
        resolveEfetivoTotal(supabase, latestRows || []),
        resolveEfetivoDiario(supabase, targetReport, targetDate),
      ]);

      return res.status(200).json({
        ok: true,
        report: targetReport || null,
        efetivoTotal: efetivoTotal || null,
        efetivoDiario: dailyResolved.efetivoDiario || [],
        dailyReportDate:
          dailyResolved.dailyDate || targetReport?.report_date || targetDate,
      });
    }

    if (req.method === 'POST') {
      const body =
        typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
      const { action } = body;
      const updatedAt = new Date().toISOString();

      if (action === 'saveEfetivo') {
        const { reportDate, efetivo, mode = 'total' } = body;
        if (!Array.isArray(efetivo)) {
          return res
            .status(400)
            .json({ ok: false, error: 'Campo efetivo inválido.' });
        }

        const isDiario = mode === 'diario';

        // =====================================================================
        // CANAL DIÁRIO: Sincronizado estritamente com a Aba Inserção / Efetivo Diário
        // =====================================================================
        if (isDiario) {
          const targetDate =
            reportDate || new Date().toISOString().split('T')[0];

          const [{ data: existingRows }, { data: topRow }] = await Promise.all([
            supabase
              .from('daily_reports')
              .select('id, report_date, shift, efetivo, notes')
              .eq('report_date', targetDate)
              .order('shift', { ascending: false })
              .order('updated_at', { ascending: false }),
            supabase
              .from('daily_reports')
              .select('report_date, efetivo, notes')
              .order('report_date', { ascending: false })
              .limit(5),
          ]);

          const existing =
            (existingRows || []).find((r) => r.shift === 'noturno') ||
            (existingRows || [])[0] ||
            null;

          const maxDate = topRow?.[0]?.report_date
            ? String(topRow[0].report_date)
            : '';
          const isLatestOrNewer = !maxDate || targetDate >= maxDate;

          if (existing) {
            const notesObj = parseNotesSafe(existing.notes);
            notesObj.efetivo_insercao = efetivo;
            const protectCol =
              isLatestOrNewer ||
              Boolean(notesObj.map_state) ||
              isEfetivoTotalMatrix(existing.efetivo);

            const updatePayload = {
              notes: JSON.stringify(notesObj),
              updated_at: updatedAt,
              ...(!protectCol ? { efetivo } : {}),
            };

            const { data: updated, error: updErr } = await supabase
              .from('daily_reports')
              .update(updatePayload)
              .eq('id', existing.id)
              .select('id, report_date, updated_at')
              .single();

            if (updErr) {
              return res.status(500).json({ ok: false, error: updErr.message });
            }

            return res.status(200).json({
              ok: true,
              mode: 'diario',
              reportId: updated.id,
              reportDate: updated.report_date,
              updatedAt: updated.updated_at,
            });
          }

          // Nova data: preserva Efetivo Total na coluna `efetivo` caso seja a mais recente
          const currentTotal = isLatestOrNewer
            ? await resolveEfetivoTotal(supabase, topRow || [])
            : null;

          const { data: inserted, error: insErr } = await supabase
            .from('daily_reports')
            .insert({
              report_date: targetDate,
              shift: 'noturno',
              efetivo: currentTotal || efetivo,
              recursos: [],
              incendios: [],
              outras: [],
              notes: JSON.stringify({ efetivo_insercao: efetivo }),
              version: 1,
              created_at: updatedAt,
              updated_at: updatedAt,
            })
            .select('id, report_date, updated_at')
            .single();

          if (insErr) {
            return res.status(500).json({ ok: false, error: insErr.message });
          }

          return res.status(200).json({
            ok: true,
            mode: 'diario',
            reportId: inserted.id,
            reportDate: inserted.report_date,
            updatedAt: inserted.updated_at,
          });
        }

        // =====================================================================
        // CANAL TOTAL: Sincronizado com `report_data` (id=1) + `daily_reports.efetivo` (mais recente)
        // =====================================================================
        const { data: existingRd } = await supabase
          .from('report_data')
          .select('id, data, version')
          .eq('id', 1)
          .maybeSingle();

        const prevRdData =
          existingRd?.data && typeof existingRd.data === 'object'
            ? existingRd.data
            : {};

        const nextRdPayload = {
          ...prevRdData,
          efetivo,
          efetivo_total: efetivo,
          updated_at: updatedAt,
        };

        if (existingRd) {
          await supabase
            .from('report_data')
            .update({
              data: nextRdPayload,
              updated_at: updatedAt,
              version: Number(existingRd.version || 0) + 1,
            })
            .eq('id', 1);
        } else {
          await supabase.from('report_data').insert({
            id: 1,
            data: nextRdPayload,
            updated_at: updatedAt,
            version: 1,
          });
        }

        const { data: latestRows, error: searchErr } = await supabase
          .from('daily_reports')
          .select('id, report_date, efetivo, notes')
          .order('report_date', { ascending: false })
          .order('updated_at', { ascending: false })
          .limit(1);

        if (searchErr) {
          return res.status(500).json({ ok: false, error: searchErr.message });
        }

        const existing =
          latestRows && latestRows.length > 0 ? latestRows[0] : null;

        if (existing) {
          const notesObj = parseNotesSafe(existing.notes);
          if (
            !Array.isArray(notesObj.efetivo_insercao) &&
            !notesObj.map_state &&
            Array.isArray(existing.efetivo) &&
            existing.efetivo.length > 0 &&
            !isEfetivoTotalMatrix(existing.efetivo)
          ) {
            notesObj.efetivo_insercao = existing.efetivo;
          }

          const { data: updated, error: updErr } = await supabase
            .from('daily_reports')
            .update({
              efetivo,
              notes: JSON.stringify(notesObj),
              updated_at: updatedAt,
            })
            .eq('id', existing.id)
            .select('id, report_date, updated_at')
            .single();

          if (updErr) {
            return res.status(500).json({ ok: false, error: updErr.message });
          }

          return res.status(200).json({
            ok: true,
            mode: 'total',
            reportId: updated.id,
            reportDate: updated.report_date,
            updatedAt: updated.updated_at,
          });
        }

        const finalDate = reportDate || new Date().toISOString().split('T')[0];
        const { data: inserted, error: insErr } = await supabase
          .from('daily_reports')
          .insert({
            report_date: finalDate,
            shift: 'noturno',
            efetivo,
            recursos: [],
            incendios: [],
            outras: [],
            notes: JSON.stringify({ efetivo_insercao: [] }),
            version: 1,
            created_at: updatedAt,
            updated_at: updatedAt,
          })
          .select('id, report_date, updated_at')
          .single();

        if (insErr) {
          return res.status(500).json({ ok: false, error: insErr.message });
        }

        return res.status(200).json({
          ok: true,
          mode: 'total',
          reportId: inserted.id,
          reportDate: inserted.report_date,
          updatedAt: inserted.updated_at,
        });
      }

      if (action === 'saveMapState') {
        const {
          targetDate,
          shift = 'noturno',
          mapState,
          efetivo,
          recursos,
        } = body;
        const finalDate = targetDate || new Date().toISOString().split('T')[0];

        const { data: existingRows, error: searchErr } = await supabase
          .from('daily_reports')
          .select('id, notes, efetivo, recursos')
          .eq('report_date', finalDate)
          .order('updated_at', { ascending: false })
          .limit(1);

        if (searchErr) {
          return res.status(500).json({ ok: false, error: searchErr.message });
        }

        const existing =
          existingRows && existingRows.length > 0 ? existingRows[0] : null;

        const notesObj = parseNotesSafe(existing?.notes);

        // Preserva o Efetivo Diário antes de marcar `map_state` se a linha era diária
        if (
          existing &&
          !Array.isArray(notesObj.efetivo_insercao) &&
          !notesObj.map_state &&
          Array.isArray(existing.efetivo) &&
          existing.efetivo.length > 0 &&
          !isEfetivoTotalMatrix(existing.efetivo)
        ) {
          notesObj.efetivo_insercao = existing.efetivo;
        }

        notesObj.map_state = {
          ...(mapState || {}),
          updatedAt,
          reportDate: finalDate,
        };

        if (existing) {
          const patch = {
            notes: JSON.stringify(notesObj),
            updated_at: updatedAt,
          };
          if (Array.isArray(efetivo) && efetivo.length > 0) {
            patch.efetivo = efetivo;
          }
          if (Array.isArray(recursos) && recursos.length > 0) {
            patch.recursos = recursos;
          }

          const { error: updErr } = await supabase
            .from('daily_reports')
            .update(patch)
            .eq('id', existing.id);

          if (updErr) {
            return res.status(500).json({ ok: false, error: updErr.message });
          }

          return res.status(200).json({
            ok: true,
            reportId: existing.id,
            reportDate: finalDate,
            updatedAt,
          });
        }

        const { data: inserted, error: insErr } = await supabase
          .from('daily_reports')
          .insert({
            report_date: finalDate,
            shift,
            notes: JSON.stringify(notesObj),
            efetivo: Array.isArray(efetivo) ? efetivo : [],
            recursos: Array.isArray(recursos) ? recursos : [],
            incendios: [],
            outras: [],
            version: 1,
            created_at: updatedAt,
            updated_at: updatedAt,
          })
          .select('id')
          .single();

        if (insErr) {
          return res.status(500).json({ ok: false, error: insErr.message });
        }

        return res.status(200).json({
          ok: true,
          reportId: inserted.id,
          reportDate: finalDate,
          updatedAt,
        });
      }

      return res
        .status(400)
        .json({ ok: false, error: `Ação desconhecida: ${action}` });
    }

    return res.status(405).json({ ok: false, error: 'Método não permitido.' });
  } catch (err) {
    console.error('[api/map-sync] Erro interno:', err);
    return res
      .status(500)
      .json({ ok: false, error: err?.message || String(err) });
  }
}
