import {
  MUNICIPIOS_POLO_LIST,
  BASES_TEMPORARIAS_LIST,
  BENCHMARK_PERMANENTE_CBMAM,
  BENCHMARK_MUNICIPIOS_OPERACIONAL,
  BENCHMARK_BASES_OPERACIONAL,
  getOficialEfetivoArray,
  norm,
} from '../data/efetivoOficial';
import { OPERACAO_RECURSOS_MUNICIPIOS } from '../data/operacaoAmazonasData';
import { findCoordinates } from '../utils/spreadsheetParser';
import { supabase } from './supabaseClient';

const LOCAL_STORAGE_BACKUP_PREFIX = 'cbmam_map_supabase_backup_';

/**
 * Converte a matriz de 160 meios materiais para a estrutura da coluna `recursos` do Supabase
 */
export function buildSupabaseRecursosArray() {
  const RECURSOS_COLUMNS_KEYS = [
    'abt',
    'at',
    'aem',
    'atp',
    'ata',
    'abf',
    'atf',
    'abs',
    'abtf',
    'pipa',
    'dosa',
    'crs',
    'ar',
    'ur',
    'gse',
    'mt',
    'ta',
    'quadriciclo',
    'embarcacao',
    'picape_fn',
    'picape_muni',
    'autoarp',
    'picape_esfron',
    'helicoptero',
    'aviao',
    'jetski',
  ];
  return OPERACAO_RECURSOS_MUNICIPIOS.map((r) => {
    const row = { mun: r.mun };
    for (const k of RECURSOS_COLUMNS_KEYS) {
      row[k] = Number(r[k]) || 0;
    }
    return row;
  });
}

export function buildSupabaseEfetivoArray() {
  return getOficialEfetivoArray('total');
}

const MAP_SYNC_API = '/api/map-sync';

/**
 * Lista todas as datas disponíveis no banco de dados Supabase (ordenadas da mais recente para a mais antiga)
 */
export async function fetchAvailableDates() {
  try {
    const resp = await fetch(`${MAP_SYNC_API}?action=dates`, {
      cache: 'no-store',
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const json = await resp.json();
    if (!json.ok) {
      throw new Error(json.error || 'Erro ao listar datas');
    }
    return Array.isArray(json.dates) ? json.dates : [];
  } catch (err) {
    console.warn('[MapSync] Aviso ao obter datas:', err);
    return [];
  }
}

/**
 * Converte o array de efetivo do Supabase em tokens no mapa
 */
export function generateTokensFromEfetivo(efetivoList) {
  if (!Array.isArray(efetivoList) || efetivoList.length === 0) return null;

  const tokens = [];
  efetivoList.forEach((item) => {
    const muniName = item.mun;
    if (!muniName) return;

    const coords = findCoordinates(muniName);
    const cx = coords.x;
    const cy = coords.y;

    let offsetIdx = 0;
    const addTk = (type, count, label) => {
      if (!count || count <= 0) return;
      const offX = (offsetIdx % 3) * 28 - 28;
      const offY = Math.floor(offsetIdx / 3) * 28 - 14;
      offsetIdx += 1;
      tokens.push({
        id: `tk-${muniName.toLowerCase().replace(/[^a-z0-9]/g, '_')}-${type}-${tokens.length}`,
        type,
        muni: muniName,
        x: Math.round(cx + offX),
        y: Math.round(cy + offY),
        count,
        label,
      });
    };

    const milCount =
      Number(item.cbmam) ||
      Number(item.servico) ||
      (Number(item.ord) || 0) +
        (Number(item.opamv) || 0) +
        (Number(item.opam_ref) || 0);

    if (milCount > 0)
      addTk('serv_ord', milCount, `${milCount} Militares CBMAM`);
    if (Number(item.cbmsp) > 0)
      addTk('serv_ord', Number(item.cbmsp), `${item.cbmsp} CBMSP`);
    if (Number(item.prevfogo) > 0)
      addTk('prevfogo', Number(item.prevfogo), `${item.prevfogo} Prevfogo`);
    if (Number(item.fn) > 0)
      addTk('fn', Number(item.fn), `${item.fn} Força Nacional`);
    if (Number(item.brig_mun) > 0)
      addTk('brigadista', Number(item.brig_mun), `${item.brig_mun} Brig. Mun.`);
    if (Number(item.brig_semas) > 0)
      addTk(
        'brigadista_sema',
        Number(item.brig_semas),
        `${item.brig_semas} Brig. SEMA`
      );
    if (!item.brig_mun && !item.brig_semas && Number(item.brig) > 0) {
      addTk('brigadista', Number(item.brig), `${item.brig} Brigadistas`);
    }
  });

  return tokens.length > 0 ? tokens : null;
}

/**
 * Converte o array de recursos de uma data do Supabase em tokens no mapa caso a data não tenha map_state explícito
 */
function generateTokensFromRecursos(recursosList) {
  if (!Array.isArray(recursosList) || recursosList.length === 0) return [];
  const tokens = [];

  recursosList.forEach((rec) => {
    const muniName = rec.mun || rec.muni;
    if (!muniName) return;

    const coords = findCoordinates(muniName);
    const cx = coords.x;
    const cy = coords.y;

    let offsetIdx = 3;
    const addTk = (type, count, label) => {
      if (!count || count <= 0) return;
      const offX = (offsetIdx % 3) * 28 - 28;
      const offY = Math.floor(offsetIdx / 3) * 28 - 14;
      offsetIdx += 1;
      tokens.push({
        id: `tk-vtr-${muniName.toLowerCase().replace(/[^a-z0-9]/g, '_')}-${type}-${tokens.length}`,
        type,
        muni: muniName,
        x: Math.round(cx + offX),
        y: Math.round(cy + offY),
        count,
        label,
      });
    };

    if (rec.abt > 0) addTk('vtr_abt', rec.abt, `${rec.abt} ABT CBMAM`);
    const florestal =
      (rec.atf || 0) +
      (rec.abf || 0) +
      (rec.ata || 0) +
      (rec.at || 0) +
      (rec.picape_esfron || 0) +
      (rec.picape_fn || 0) +
      (rec.picape_muni || 0) +
      (rec.ar || 0);
    if (florestal > 0)
      addTk('vtr_florestal', florestal, `${florestal} Combate/Apoio Florestal`);
    const resgate =
      (rec.ur || 0) +
      (rec.abs || 0) +
      (rec.crs || 0) +
      (rec.gse || 0) +
      (rec.dosa || 0);
    if (resgate > 0) addTk('vtr_ur', resgate, `${resgate} UR / Resgate / GSE`);
    const fluvial = (rec.embarcacao || 0) + (rec.jetski || 0);
    if (fluvial > 0)
      addTk('embarcacao', fluvial, `${fluvial} Fluvial (Lancha/Jet)`);
    if (rec.helicoptero > 0)
      addTk('helicoptero', rec.helicoptero, `${rec.helicoptero} Harpia CBMAM`);
    if (rec.aviao > 0)
      addTk('air_tractor', rec.aviao, `${rec.aviao} Air Tractor`);
  });

  return tokens;
}

/**
 * Harmoniza o array de EFETIVO TOTAL com os benchmarks oficiais (espelha `consolidado` do projeto Relatório)
 */
export function harmonizeWithBenchmarks(efetivoArray) {
  const baseNormSet = new Set(BASES_TEMPORARIAS_LIST.map((b) => norm(b)));
  const efMap = new Map();

  if (Array.isArray(efetivoArray)) {
    efetivoArray.forEach((r) => {
      const rawMun = r?.mun ?? r?.municipio;
      if (!rawMun) return;
      const isBase =
        r.tipo === 'base' ||
        norm(rawMun).includes('km 53') ||
        (r.tipo !== 'capital' &&
          r.tipo !== 'interior' &&
          baseNormSet.has(norm(rawMun)));
      const canKey =
        isBase && norm(rawMun).includes('km 53')
          ? norm('Autazes Posto Km 53')
          : norm(rawMun);
      efMap.set(`${isBase ? 'base' : 'mun'}:${canKey}`, r);
    });
  }

  const harmonized = [];

  // 1. Polos (26)
  MUNICIPIOS_POLO_LIST.forEach((nome) => {
    const isCap = nome === 'Manaus';
    const key = `mun:${norm(nome)}`;
    const raw = efMap.get(key);
    const bm = BENCHMARK_MUNICIPIOS_OPERACIONAL[nome] || {};
    const bm_perm = BENCHMARK_PERMANENTE_CBMAM[nome] || 0;
    const isCustom = !!raw?._custom;

    const cbmam = Number(
      isCustom
        ? (raw?.cbmam ?? raw?.serv_ord ?? raw?.servico ?? raw?.ord ?? bm_perm)
        : raw?.cbmam || raw?.serv_ord || raw?.servico || raw?.ord || bm_perm
    );
    const serv_ord = cbmam;
    const opamv = Number(
      isCustom ? (raw?.opamv ?? 0) : raw?.opamv || bm.opamv || 0
    );
    const opam_ref = Number(
      isCustom ? (raw?.opam_ref ?? 0) : raw?.opam_ref || bm.opam_ref || 0
    );
    const inc1 = Number(isCustom ? (raw?.inc1 ?? 0) : raw?.inc1 || 0);
    const inc2 = Number(isCustom ? (raw?.inc2 ?? 0) : raw?.inc2 || 0);
    const inc3 = Number(isCustom ? (raw?.inc3 ?? 0) : raw?.inc3 || 0);
    const cbmsp = Number(isCustom ? (raw?.cbmsp ?? 0) : raw?.cbmsp || 0);
    const prevfogo = Number(
      isCustom ? (raw?.prevfogo ?? 0) : raw?.prevfogo || bm.prevfogo || 0
    );
    const fn = Number(isCustom ? (raw?.fn ?? 0) : raw?.fn || bm.fn || 0);
    const marinha = Number(isCustom ? (raw?.marinha ?? 0) : raw?.marinha || 0);
    const seg = Number(isCustom ? (raw?.seg ?? 0) : raw?.seg || 0);
    const brig_mun = Number(
      isCustom ? (raw?.brig_mun ?? 0) : raw?.brig_mun || bm.brig_mun || 0
    );
    const brig_semas = Number(
      isCustom ? (raw?.brig_semas ?? 0) : raw?.brig_semas || bm.brig_semas || 0
    );

    const total =
      opamv +
      opam_ref +
      inc1 +
      inc2 +
      inc3 +
      cbmsp +
      prevfogo +
      fn +
      marinha +
      seg +
      brig_mun +
      brig_semas;

    harmonized.push({
      mun: nome,
      tipo: isCap ? 'capital' : 'interior',
      serv_ord,
      ord: serv_ord,
      servico: serv_ord,
      cbmam,
      opamv,
      opam_ref,
      inc1,
      inc2,
      inc3,
      prevfogo,
      fn,
      marinha,
      cbmsp,
      seg,
      brig_mun,
      brig_semas,
      total,
      _custom: isCustom,
    });
  });

  // 2. Bases (12)
  BASES_TEMPORARIAS_LIST.forEach((nome) => {
    const key = `base:${norm(nome)}`;
    const raw = efMap.get(key);
    const bm = BENCHMARK_BASES_OPERACIONAL[nome] || {};
    const isCustom = !!raw?._custom;

    const cbmam = Number(isCustom ? (raw?.cbmam ?? raw?.serv_ord ?? 0) : 0);
    const opamv = Number(
      isCustom ? (raw?.opamv ?? 0) : raw?.opamv || bm.opamv || 0
    );
    const opam_ref = Number(
      isCustom ? (raw?.opam_ref ?? 0) : raw?.opam_ref || bm.opam_ref || 0
    );
    const inc1 = Number(isCustom ? (raw?.inc1 ?? 0) : raw?.inc1 || 0);
    const inc2 = Number(isCustom ? (raw?.inc2 ?? 0) : raw?.inc2 || 0);
    const inc3 = Number(isCustom ? (raw?.inc3 ?? 0) : raw?.inc3 || 0);
    const cbmsp = Number(isCustom ? (raw?.cbmsp ?? 0) : raw?.cbmsp || 0);
    const prevfogo = Number(
      isCustom ? (raw?.prevfogo ?? 0) : raw?.prevfogo || bm.prevfogo || 0
    );
    const fn = Number(isCustom ? (raw?.fn ?? 0) : raw?.fn || bm.fn || 0);
    const marinha = Number(isCustom ? (raw?.marinha ?? 0) : raw?.marinha || 0);
    const seg = Number(isCustom ? (raw?.seg ?? 0) : raw?.seg || 0);
    const brig_mun = Number(
      isCustom ? (raw?.brig_mun ?? 0) : raw?.brig_mun || bm.brig_mun || 0
    );
    const brig_semas = Number(
      isCustom ? (raw?.brig_semas ?? 0) : raw?.brig_semas || bm.brig_semas || 0
    );

    const total =
      cbmam +
      opamv +
      opam_ref +
      inc1 +
      inc2 +
      inc3 +
      cbmsp +
      prevfogo +
      fn +
      marinha +
      seg +
      brig_mun +
      brig_semas;

    harmonized.push({
      mun: nome,
      tipo: 'base',
      serv_ord: cbmam,
      ord: cbmam,
      servico: cbmam,
      cbmam,
      opamv,
      opam_ref,
      inc1,
      inc2,
      inc3,
      prevfogo,
      fn,
      marinha,
      cbmsp,
      seg,
      brig_mun,
      brig_semas,
      total,
      _custom: isCustom,
    });
  });

  return harmonized;
}

function getRowNum(r, ...keys) {
  if (!r) return 0;
  for (const k of keys) {
    if (r[k] !== undefined && r[k] !== null && r[k] !== '') {
      const n = Number(r[k]);
      if (!Number.isNaN(n)) return Math.max(0, n);
    }
  }
  return 0;
}

/**
 * Normaliza estritamente o EFETIVO DIÁRIO (Inserção) sem aplicar nenhum fallback de Efetivo Total/Permanente.
 * Espelha 100% os números da aba Inserção e Efetivo Diário do projeto Relatório.
 */
export function normalizeEfetivoDiario(efetivoArray) {
  const baseNormSet = new Set(BASES_TEMPORARIAS_LIST.map((b) => norm(b)));
  const efMap = new Map();

  if (Array.isArray(efetivoArray)) {
    efetivoArray.forEach((r) => {
      const rawMun = r?.mun ?? r?.municipio;
      if (!rawMun) return;
      const isBase =
        r.tipo === 'base' ||
        norm(rawMun).includes('km 53') ||
        (r.tipo !== 'capital' &&
          r.tipo !== 'interior' &&
          baseNormSet.has(norm(rawMun)));
      const canKey =
        isBase && norm(rawMun).includes('km 53')
          ? norm('Autazes Posto Km 53')
          : norm(rawMun);
      efMap.set(`${isBase ? 'base' : 'mun'}:${canKey}`, r);
    });
  }

  const buildDailyRow = (raw, nome, tipo) => {
    const cbmam = getRowNum(raw, 'cbmam', 'serv_ord', 'servico', 'ord');
    const opamv = getRowNum(raw, 'opamv');
    const opam_ref = getRowNum(raw, 'opam_ref');
    const inc1 = getRowNum(raw, 'inc1', 'inc_1');
    const inc2 = getRowNum(raw, 'inc2', 'inc_2');
    const inc3 = getRowNum(raw, 'inc3', 'inc_3');
    const cbmsp = getRowNum(raw, 'cbmsp');
    const prevfogo = getRowNum(raw, 'prevfogo');
    const fn = getRowNum(raw, 'fn');
    const marinha = getRowNum(raw, 'marinha', 'icmbio');
    const seg = getRowNum(raw, 'seg', 'sec');

    const hasBrigSub =
      raw &&
      (raw.brig_mun !== undefined ||
        raw.brig_semas !== undefined ||
        raw.brig_sema !== undefined);
    const brig_semas = getRowNum(raw, 'brig_semas', 'brig_sema');
    const brig_mun = hasBrigSub
      ? getRowNum(raw, 'brig_mun')
      : getRowNum(raw, 'brig');

    const total =
      cbmam +
      seg +
      opamv +
      opam_ref +
      inc1 +
      inc2 +
      inc3 +
      cbmsp +
      prevfogo +
      fn +
      marinha +
      brig_mun +
      brig_semas;

    return {
      mun: nome,
      tipo,
      serv_ord: cbmam,
      ord: cbmam,
      servico: cbmam,
      cbmam,
      opamv,
      opam_ref,
      inc1,
      inc2,
      inc3,
      prevfogo,
      fn,
      marinha,
      cbmsp,
      seg,
      brig: brig_mun + brig_semas,
      brig_mun,
      brig_semas,
      total,
      _custom: true,
    };
  };

  const out = [];
  const addedKeys = new Set();

  MUNICIPIOS_POLO_LIST.forEach((nome) => {
    const tipo = nome === 'Manaus' ? 'capital' : 'interior';
    const key = `mun:${norm(nome)}`;
    addedKeys.add(key);
    out.push(buildDailyRow(efMap.get(key), nome, tipo));
  });

  BASES_TEMPORARIAS_LIST.forEach((nome) => {
    const key = `base:${norm(nome)}`;
    addedKeys.add(key);
    out.push(buildDailyRow(efMap.get(key), nome, 'base'));
  });

  // Inclui eventuais municípios/bases extras adicionados na Inserção que possuam efetivo > 0
  for (const [key, raw] of efMap.entries()) {
    if (addedKeys.has(key)) continue;
    const isBase = key.startsWith('base:');
    const row = buildDailyRow(
      raw,
      raw.mun || raw.municipio,
      isBase ? 'base' : 'interior'
    );
    if (row.total > 0) {
      out.push(row);
    }
  }

  return out;
}

function isTotalMatrixClient(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return false;
  const manaus = rows.find(
    (r) => norm(r?.mun ?? r?.municipio) === 'manaus' && r?.tipo !== 'base'
  );
  if (!manaus) return false;
  const cbmam = Number(
    manaus.cbmam ?? manaus.serv_ord ?? manaus.ord ?? manaus.servico ?? 0
  );
  const tot =
    manaus.total !== undefined && manaus.total !== null
      ? Number(manaus.total)
      : null;
  return (
    (cbmam >= 400 && tot !== null && tot < cbmam) ||
    (manaus._custom === false && cbmam >= 400)
  );
}

/**
 * Fallback direto via cliente Supabase caso `/api/map-sync` não responda
 */
async function fetchDirectFromSupabase(targetDate = null) {
  let query = supabase
    .from('daily_reports')
    .select(
      'id, report_date, shift, notes, efetivo, recursos, version, updated_at'
    )
    .order('report_date', { ascending: false })
    .order('updated_at', { ascending: false })
    .limit(25);

  if (targetDate) {
    query = query.lte('report_date', targetDate);
  }

  const [{ data: rows }, { data: rd }] = await Promise.all([
    query,
    supabase
      .from('report_data')
      .select('id, data, updated_at')
      .eq('id', 1)
      .maybeSingle(),
  ]);

  const list = rows || [];
  const report = targetDate
    ? list.find((r) => r.report_date === targetDate) || list[0]
    : list[0];

  const rdEfetivo = Array.isArray(rd?.data?.efetivo_total)
    ? rd.data.efetivo_total
    : Array.isArray(rd?.data?.efetivo)
      ? rd.data.efetivo
      : null;

  const totalRow = list.find(
    (r) => Array.isArray(r.efetivo) && isTotalMatrixClient(r.efetivo)
  );
  const rawTotal = totalRow?.efetivo || rdEfetivo || null;

  let rawDiario = [];
  let dailyDate = report?.report_date || targetDate;
  for (const r of list) {
    let nObj = {};
    try {
      nObj = typeof r.notes === 'string' ? JSON.parse(r.notes) : r.notes || {};
    } catch {
      nObj = {};
    }
    if (
      Array.isArray(nObj.efetivo_insercao) &&
      nObj.efetivo_insercao.length > 0
    ) {
      rawDiario = nObj.efetivo_insercao;
      dailyDate = r.report_date;
      break;
    }
    if (
      !nObj.map_state &&
      Array.isArray(r.efetivo) &&
      r.efetivo.length > 5 &&
      !isTotalMatrixClient(r.efetivo)
    ) {
      rawDiario = r.efetivo;
      dailyDate = r.report_date;
      break;
    }
  }

  return {
    report,
    efetivoTotal: rawTotal,
    efetivoDiario: rawDiario,
    dailyReportDate: dailyDate,
  };
}

/**
 * Busca o estado do mapa + ambos os canais de efetivo (Total e Diário) no Supabase
 */
export async function fetchRemoteMapState(targetDate = null) {
  try {
    let report = null;
    let rawTotal = null;
    let rawDiario = [];
    let dailyReportDate = null;

    try {
      const url = targetDate
        ? `${MAP_SYNC_API}?action=state&date=${encodeURIComponent(targetDate)}`
        : `${MAP_SYNC_API}?action=state`;

      const resp = await fetch(url, { cache: 'no-store' });
      const contentType = resp.headers.get('content-type') || '';
      if (!resp.ok || !contentType.includes('application/json')) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const json = await resp.json();
      if (!json.ok) {
        throw new Error(json.error || 'Erro ao carregar estado do banco');
      }
      report = json.report;
      rawTotal = json.efetivoTotal || report?.efetivo || null;
      rawDiario = Array.isArray(json.efetivoDiario) ? json.efetivoDiario : [];
      dailyReportDate = json.dailyReportDate || report?.report_date || null;
    } catch {
      const direct = await fetchDirectFromSupabase(targetDate);
      report = direct.report;
      rawTotal = direct.efetivoTotal;
      rawDiario = direct.efetivoDiario;
      dailyReportDate = direct.dailyReportDate;
    }

    const finalEfetivoTotal = harmonizeWithBenchmarks(rawTotal);
    const finalEfetivoDiario = normalizeEfetivoDiario(rawDiario);

    if (!report) {
      return {
        ok: true,
        reportDate: targetDate || new Date().toISOString().split('T')[0],
        dailyReportDate:
          dailyReportDate ||
          targetDate ||
          new Date().toISOString().split('T')[0],
        tokens: generateTokensFromEfetivo(finalEfetivoTotal),
        efetivo: finalEfetivoTotal,
        efetivoTotal: finalEfetivoTotal,
        efetivoDiario: finalEfetivoDiario,
        muniStatuses: null,
        muniNotes: null,
      };
    }

    let mapState = null;
    if (report.notes) {
      try {
        const parsedNotes =
          typeof report.notes === 'string'
            ? JSON.parse(report.notes)
            : report.notes;

        if (parsedNotes && parsedNotes.map_state) {
          mapState = parsedNotes.map_state;
        }
      } catch (parseErr) {
        console.warn('[MapSync] Erro no parse de notes:', parseErr);
      }
    }

    let tokens = mapState?.tokens || null;
    const muniStatuses = mapState?.muniStatuses || null;
    const muniNotes = mapState?.muniNotes || null;

    if (!tokens || tokens.length === 0) {
      const efTokens = generateTokensFromEfetivo(finalEfetivoTotal) || [];
      const recTokens =
        Array.isArray(report.recursos) && report.recursos.length > 0
          ? generateTokensFromRecursos(report.recursos)
          : [];
      const combined = [...efTokens, ...recTokens];
      if (combined.length > 0) tokens = combined;
    }

    return {
      ok: true,
      source: 'api-map-sync',
      reportId: report.id,
      reportDate: report.report_date,
      dailyReportDate: dailyReportDate || report.report_date,
      shift: report.shift,
      hasMapState: !!mapState,
      tokens,
      muniStatuses,
      muniNotes,
      efetivo: finalEfetivoTotal,
      efetivoTotal: finalEfetivoTotal,
      efetivoDiario: finalEfetivoDiario,
      recursos: report.recursos || null,
      updatedAt: mapState?.updatedAt || report.updated_at,
    };
  } catch (err) {
    console.warn('[MapSync] Aviso na comunicação com o banco:', err);
    const fallbackTotal = getOficialEfetivoArray('total');
    const fallbackDiario = normalizeEfetivoDiario([]);
    return {
      ok: true,
      reportDate: targetDate || new Date().toISOString().split('T')[0],
      dailyReportDate: targetDate || new Date().toISOString().split('T')[0],
      tokens: generateTokensFromEfetivo(fallbackTotal),
      efetivo: fallbackTotal,
      efetivoTotal: fallbackTotal,
      efetivoDiario: fallbackDiario,
      muniStatuses: null,
      muniNotes: null,
    };
  }
}

/**
 * Salva permanentemente o estado tático do mapa para uma data específica.
 */
export async function saveRemoteMapState({
  targetDate = null,
  tokens,
  muniStatuses,
  muniNotes,
  efetivoMatriz,
  supabaseEfetivo,
  supabaseRecursos,
  shift = 'noturno',
}) {
  const finalDate = targetDate || new Date().toISOString().split('T')[0];
  const updatedAt = new Date().toISOString();

  try {
    localStorage.setItem(
      `${LOCAL_STORAGE_BACKUP_PREFIX}${finalDate}`,
      JSON.stringify({
        updatedAt,
        tokens,
        muniStatuses,
        muniNotes,
      })
    );
  } catch {
    // ignore local storage backup failure
  }

  try {
    const resp = await fetch(MAP_SYNC_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'saveMapState',
        targetDate: finalDate,
        shift,
        mapState: {
          version: '2.0',
          updatedAt,
          reportDate: finalDate,
          tokens: Array.isArray(tokens) ? tokens : [],
          muniStatuses: muniStatuses || {},
          muniNotes: muniNotes || {},
          efetivoMatriz: efetivoMatriz || null,
        },
        efetivo: supabaseEfetivo || null,
        recursos: supabaseRecursos || null,
      }),
    });

    const json = await resp.json().catch(() => ({}));
    if (!resp.ok || !json.ok) {
      console.warn('[MapSync] Erro ao salvar estado no banco:', json.error);
      return { ok: true, offline: true, reportDate: finalDate, updatedAt };
    }

    return {
      ok: true,
      reportId: json.reportId,
      reportDate: json.reportDate || finalDate,
      updatedAt: json.updatedAt || updatedAt,
    };
  } catch (err) {
    console.warn('[MapSync] Exceção ao salvar estado no banco:', err);
    return {
      ok: true,
      offline: true,
      reportDate: finalDate,
      updatedAt,
    };
  }
}

/**
 * Salva o array de efetivo no canal correspondente ('total' ou 'diario') via /api/map-sync
 */
export async function saveRemoteEfetivo(
  reportDate,
  newEfetivo,
  mode = 'total'
) {
  try {
    const resp = await fetch(MAP_SYNC_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'saveEfetivo',
        mode: mode === 'diario' ? 'diario' : 'total',
        reportDate: reportDate || new Date().toISOString().split('T')[0],
        efetivo: newEfetivo,
      }),
    });

    const json = await resp.json().catch(() => ({}));
    if (!resp.ok || !json.ok) {
      const errMsg =
        json.error || `Falha HTTP ${resp.status} ao gravar no banco.`;
      console.error('[MapSync] Erro ao salvar efetivo no Supabase:', errMsg);
      return { ok: false, error: errMsg };
    }

    return {
      ok: true,
      mode: json.mode || mode,
      reportId: json.reportId,
      reportDate: json.reportDate,
      updatedAt: json.updatedAt,
    };
  } catch (err) {
    console.error('[MapSync] Erro ao salvar efetivo no Supabase:', err);
    return { ok: false, error: err?.message || String(err) };
  }
}
