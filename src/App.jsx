import React, {
  useState,
  useEffect,
  useMemo,
  useRef,
  lazy,
  Suspense,
} from 'react';
import { Header } from './components/Header';
import { TacticalSidebar } from './components/TacticalSidebar';
import { OperationalMap } from './components/OperationalMap';
import { BriefingOverlay } from './components/BriefingOverlay';
import { AMAZONAS_DATA } from './data/amazonasData';
import { INITIAL_REAL_SCENARIO } from './data/tacticalAssets';
import { exportSvgToPng } from './utils/exportMap';
import { generateShareableUrl, parseShareableUrl } from './utils/shareLink';
import {
  fetchRemoteMapState,
  saveRemoteMapState,
  saveRemoteEfetivo,
  generateTokensFromEfetivo,
  harmonizeWithBenchmarks,
  normalizeEfetivoDiario,
} from './services/mapSyncService';
import { supabase } from './services/supabaseClient';
import { getOficialEfetivoArray, norm } from './data/efetivoOficial';

// Lazy-loading dos modais pesados para reduzir drasticamente o bundle inicial
const MunicipalityDrawer = lazy(() =>
  import('./components/MunicipalityDrawer').then((m) => ({
    default: m.MunicipalityDrawer,
  }))
);
const TokenEditModal = lazy(() =>
  import('./components/TokenEditModal').then((m) => ({
    default: m.TokenEditModal,
  }))
);
const RelatorioOficialModal = lazy(() =>
  import('./components/RelatorioOficialModal').then((m) => ({
    default: m.RelatorioOficialModal,
  }))
);
const EfetivoModal = lazy(() =>
  import('./components/EfetivoModal').then((m) => ({
    default: m.EfetivoModal,
  }))
);
const AeronavesModal = lazy(() =>
  import('./components/AeronavesModal').then((m) => ({
    default: m.AeronavesModal,
  }))
);

const STORAGE_KEY_TOKENS = 'cbmam_operational_tokens_v9_04112026_891';
const STORAGE_KEY_STATUSES = 'cbmam_muni_statuses_v8';
const STORAGE_KEY_NOTES = 'cbmam_muni_notes_v8';

export default function App() {
  // Inicializa a partir de link compartilhado (URL hash) se existir, ou do localStorage, ou do cenário padrão
  const sharedMission = useMemo(() => parseShareableUrl(), []);

  // Limpa hash de missão da URL após leitura inicial para não resetar nem sobrescrever dados ao dar F5
  useEffect(() => {
    if (
      typeof window !== 'undefined' &&
      window.location.hash &&
      window.location.hash.startsWith('#missao=')
    ) {
      window.history.replaceState(
        null,
        '',
        window.location.pathname + window.location.search
      );
    }
  }, []);

  // Estado dos recursos posicionados no mapa (Persistência Blindada)
  const [tokens, setTokens] = useState(() => {
    // 1. Prioridade: dados salvos no localStorage pelo usuário
    try {
      const saved = localStorage.getItem(STORAGE_KEY_TOKENS);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (e) {
      console.warn('Erro ao ler localStorage', e);
    }

    // 2. Link compartilhado novo recebido na URL
    if (
      sharedMission &&
      Array.isArray(sharedMission.tokens) &&
      sharedMission.tokens.length > 0
    ) {
      return sharedMission.tokens;
    }

    // 3. Fallback Oficial Permanente (886 Operacionais do Briefing)
    return INITIAL_REAL_SCENARIO;
  });

  // Status de cada município
  const [muniStatuses, setMuniStatuses] = useState(() => {
    if (sharedMission && sharedMission.muniStatuses)
      return sharedMission.muniStatuses;
    try {
      const saved = localStorage.getItem(STORAGE_KEY_STATUSES);
      if (saved) return JSON.parse(saved);
    } catch (e) {
      // Ignore parse errors
    }
    return {
      Manaus: 'normal',
      'Presidente Figueiredo': 'normal',
      Itacoatiara: 'normal',
      Parintins: 'normal',
      Humaitá: 'arco_fogo',
      Lábrea: 'arco_fogo',
      'Boca do Acre': 'arco_fogo',
      Apuí: 'arco_fogo',
    };
  });

  // Notas operacionais de cada município
  const [muniNotes, setMuniNotes] = useState(() => {
    if (sharedMission && sharedMission.muniNotes)
      return sharedMission.muniNotes;
    try {
      const saved = localStorage.getItem(STORAGE_KEY_NOTES);
      if (saved) return JSON.parse(saved);
    } catch (e) {
      // Ignore parse errors
    }
    return {};
  });

  // Município atualmente selecionado
  const [selectedMuniName, setSelectedMuniName] = useState(null);

  // Token sendo editado no modal
  const [editingToken, setEditingToken] = useState(null);

  // Camadas táticas ativas
  const [showArcoDoFogo, setShowArcoDoFogo] = useState(true);
  const [showLabels, setShowLabels] = useState(true);

  // Controle de visibilidade de todos os ícones no mapa
  const [showAllTokens, setShowAllTokens] = useState(true);

  // Controle de visibilidade dos pontos de efetivo CBMAM no mapa
  const [showEfetivo, setShowEfetivo] = useState(true);

  // Controle de visibilidade das viaturas (toggle dedicado)
  const [showViaturas, setShowViaturas] = useState(false);

  // Controle de expansão/recolhimento da barra lateral para ver o mapa na totalidade
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);

  // Controle de expansão/subida da barra superior para ver o mapa na totalidade
  const [isHeaderOpen, setIsHeaderOpen] = useState(true);

  // Tema do mapa: Político colorido como padrão, com opção Tático C2 e CRBM
  const [mapTheme, setMapTheme] = useState(() => {
    try {
      const saved = localStorage.getItem('cbmam_map_theme_v1');
      if (saved === 'politico' || saved === 'tatico' || saved === 'crbm') {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'politico';
  });

  useEffect(() => {
    try {
      localStorage.setItem('cbmam_map_theme_v1', mapTheme);
    } catch {
      // ignore
    }
  }, [mapTheme]);

  // Filtro ativo na barra lateral (CRBM / Força / Bases / Arco do Fogo)
  const [activeFilter, setActiveFilter] = useState('todos');

  // Modo Sala de Situação / Telão (apresentação limpa)
  const [isBriefingMode, setIsBriefingMode] = useState(false);

  // Modais de Efetivo e Aeronaves
  const [showRelatorioModal, setShowRelatorioModal] = useState(false);
  const [showEfetivoModal, setShowEfetivoModal] = useState(false);
  const [efetivoEditMode, setEfetivoEditMode] = useState(false);
  const [showAeronavesModal, setShowAeronavesModal] = useState(false);

  const [selectedDate, setSelectedDate] = useState(null);
  const [dailyReportDate, setDailyReportDate] = useState(null);
  const [efetivoMode, setEfetivoMode] = useState(() => {
    try {
      const saved = localStorage.getItem('cbmam_efetivo_mode_v1');
      if (saved === 'diario' || saved === 'total') return saved;
    } catch {
      // ignore
    }
    return 'total';
  });

  useEffect(() => {
    try {
      localStorage.setItem('cbmam_efetivo_mode_v1', efetivoMode);
    } catch {
      // ignore
    }
  }, [efetivoMode]);

  const [dbEfetivoTotal, setDbEfetivoTotal] = useState(() =>
    getOficialEfetivoArray('total')
  );
  const [dbEfetivoDiario, setDbEfetivoDiario] = useState(() =>
    normalizeEfetivoDiario([])
  );
  const dbEfetivo = useMemo(
    () => (efetivoMode === 'diario' ? dbEfetivoDiario : dbEfetivoTotal),
    [efetivoMode, dbEfetivoDiario, dbEfetivoTotal]
  );

  const efetivoSummaryCounts = useMemo(() => {
    const sumTot = (list) =>
      (list || []).reduce((acc, r) => acc + (Number(r.total) || 0), 0);
    return {
      total: sumTot(dbEfetivoTotal),
      diario: sumTot(dbEfetivoDiario),
    };
  }, [dbEfetivoTotal, dbEfetivoDiario]);

  const [dbRecursos, setDbRecursos] = useState(null);
  const isInitialMount = useRef(true);

  // 1. CARGA INICIAL DO SUPABASE: Carrega automaticamente Efetivo Total e Efetivo Diário do banco compartilhado
  useEffect(() => {
    let active = true;
    async function loadCloudState() {
      try {
        const remote = await fetchRemoteMapState(null);
        if (!active) return;

        if (remote.ok) {
          if (remote.reportDate) setSelectedDate(remote.reportDate);
          if (remote.dailyReportDate)
            setDailyReportDate(remote.dailyReportDate);
          if (remote.efetivoTotal) setDbEfetivoTotal(remote.efetivoTotal);
          else if (remote.efetivo) setDbEfetivoTotal(remote.efetivo);
          if (remote.efetivoDiario) setDbEfetivoDiario(remote.efetivoDiario);
          if (remote.recursos) setDbRecursos(remote.recursos);
          if (Array.isArray(remote.tokens) && remote.tokens.length > 0) {
            setTokens(remote.tokens);
            try {
              localStorage.setItem(
                STORAGE_KEY_TOKENS,
                JSON.stringify(remote.tokens)
              );
            } catch {
              // ignore
            }
          } else if (remote.efetivo && remote.efetivo.length > 0) {
            const generated = generateTokensFromEfetivo(remote.efetivo);
            if (generated && generated.length > 0) {
              setTokens(generated);
            }
          }
          if (remote.muniStatuses && typeof remote.muniStatuses === 'object') {
            setMuniStatuses(remote.muniStatuses);
            try {
              localStorage.setItem(
                STORAGE_KEY_STATUSES,
                JSON.stringify(remote.muniStatuses)
              );
            } catch {
              // ignore
            }
          }
          if (remote.muniNotes && typeof remote.muniNotes === 'object') {
            setMuniNotes(remote.muniNotes);
            try {
              localStorage.setItem(
                STORAGE_KEY_NOTES,
                JSON.stringify(remote.muniNotes)
              );
            } catch {
              // ignore
            }
          }
        } else {
          // Se não encontrou no banco, grava o cenário padrão com a data de hoje
          const todayIso = new Date().toISOString().split('T')[0];
          setSelectedDate(todayIso);
          await saveRemoteMapState({
            targetDate: todayIso,
            tokens,
            muniStatuses,
            muniNotes,
          });
        }
      } catch (err) {
        console.warn('[App] Erro na sincronização inicial com Supabase:', err);
      }
    }

    loadCloudState();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 2. SINCRONIZAÇÃO EM TEMPO REAL NO SUPABASE (Debounced 1.2s após modificações no mapa)
  useEffect(() => {
    if (isInitialMount.current) {
      isInitialMount.current = false;
      return;
    }

    const timer = setTimeout(async () => {
      try {
        const targetDate =
          selectedDate || new Date().toISOString().split('T')[0];
        await saveRemoteMapState({
          targetDate,
          tokens,
          muniStatuses,
          muniNotes,
        });
      } catch (err) {
        console.warn('[App] Erro ao sincronizar mapa com Supabase:', err);
      }
    }, 1200);

    return () => clearTimeout(timer);
  }, [tokens, muniStatuses, muniNotes, selectedDate]);

  // 3. SINCRONIZAÇÃO EM TEMPO REAL: Escuta alterações feitas no sistema de Relatórios (Inserção Diária ou Efetivo Total)
  useEffect(() => {
    const reloadRemote = async () => {
      const remote = await fetchRemoteMapState(null);
      if (remote.ok) {
        if (remote.reportDate) setSelectedDate(remote.reportDate);
        if (remote.dailyReportDate) setDailyReportDate(remote.dailyReportDate);
        if (remote.efetivoTotal) setDbEfetivoTotal(remote.efetivoTotal);
        else if (remote.efetivo) setDbEfetivoTotal(remote.efetivo);
        if (remote.efetivoDiario) setDbEfetivoDiario(remote.efetivoDiario);
        if (remote.recursos) setDbRecursos(remote.recursos);
        if (Array.isArray(remote.tokens) && remote.tokens.length > 0) {
          setTokens(remote.tokens);
        }
        if (remote.muniStatuses) setMuniStatuses(remote.muniStatuses);
        if (remote.muniNotes) setMuniNotes(remote.muniNotes);
      }
    };

    const channel = supabase
      .channel('daily_reports_realtime_sync')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'daily_reports' },
        reloadRemote
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'report_data' },
        reloadRemote
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  // Persistência local imediata no localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_TOKENS, JSON.stringify(tokens));
    } catch (e) {
      // Ignore parse errors
    }
  }, [tokens]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_STATUSES, JSON.stringify(muniStatuses));
    } catch (e) {
      // Ignore parse errors
    }
  }, [muniStatuses]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_NOTES, JSON.stringify(muniNotes));
    } catch (e) {
      // Ignore parse errors
    }
  }, [muniNotes]);

  // Município selecionado objeto
  const selectedMuni = useMemo(() => {
    if (!selectedMuniName) return null;
    return (
      AMAZONAS_DATA.municipalities.find((m) => m.name === selectedMuniName) ||
      null
    );
  }, [selectedMuniName]);

  // Tokens do município selecionado
  const selectedMuniTokens = useMemo(() => {
    if (!selectedMuniName) return [];
    return tokens.filter((t) => {
      const m = t.muni === 'Careiro' ? 'Careiro Castanho' : t.muni;
      return m === selectedMuniName || t.muni === selectedMuniName;
    });
  }, [tokens, selectedMuniName]);

  // Lista de municípios com efetivo/recursos para a barra lateral (sincronizada com o banco)
  const deployedMunis = useMemo(() => {
    const map = new Map();
    const resolveName = (raw) => {
      if (!raw) return 'Outros';
      const n = norm(raw);
      if (n === 'careiro') return 'Careiro Castanho';
      if (n === 'careiro da varzea') return 'Careiro da Várzea';
      if (n.includes('km 53')) return 'Autazes';
      const found = AMAZONAS_DATA.municipalities.find(
        (m) => norm(m.name) === n
      );
      return found ? found.name : raw;
    };

    if (Array.isArray(dbEfetivo) && dbEfetivo.length > 0) {
      dbEfetivo.forEach((r) => {
        const ef =
          efetivoMode === 'diario'
            ? Number(r.total) ||
              Number(r.cbmam || 0) +
                Number(r.opamv || 0) +
                Number(r.opam_ref || 0) +
                Number(r.inc1 || 0) +
                Number(r.inc2 || 0) +
                Number(r.inc3 || 0) +
                Number(r.seg || 0) +
                Number(r.cbmsp || 0) +
                Number(r.marinha || 0) +
                Number(r.prevfogo || 0) +
                Number(r.fn || 0) +
                Number(r.brig_mun || 0) +
                Number(r.brig_semas || 0)
            : Number(r.total) ||
              Number(r.opamv || 0) +
                Number(r.opam_ref || 0) +
                Number(r.prevfogo || 0) +
                Number(r.fn || 0) +
                Number(r.brig_mun || 0) +
                Number(r.brig_semas || 0);
        if (ef <= 0) return;
        const mName = resolveName(r.mun);
        if (!map.has(mName)) {
          const muniObj = AMAZONAS_DATA.municipalities.find(
            (m) => m.name === mName
          );
          map.set(mName, {
            name: mName,
            count: 0,
            efetivo: 0,
            inArco: muniObj ? muniObj.in_arco_fogo : false,
          });
        }
        const entry = map.get(mName);
        entry.efetivo += ef;
        entry.count += 1;
      });
    }

    tokens.forEach((tk) => {
      const mName = resolveName(tk.muni);
      if (!map.has(mName)) {
        const muniObj = AMAZONAS_DATA.municipalities.find(
          (m) => m.name === mName
        );
        map.set(mName, {
          name: mName,
          count: 0,
          efetivo: 0,
          inArco: muniObj ? muniObj.in_arco_fogo : false,
        });
      }
      map.get(mName).count += 1;
    });

    return Array.from(map.values()).sort(
      (a, b) => (b.efetivo || 0) - (a.efetivo || 0) || b.count - a.count
    );
  }, [tokens, dbEfetivo, efetivoMode]);

  // Estatísticas e KPIs em tempo real por categoria (respeitando Efetivo Diário vs Efetivo Total)
  const stats = useMemo(() => {
    let militares = 0;
    let svOrd = 0;
    let opamExtra = 0;
    let seg = 0;
    let brigadistas = 0;
    let brigadistasSema = 0;
    let prevfogo = 0;
    let fn = 0;
    let capital = 0;
    let interior = 0;
    let asaFixa = 0;
    let rotativa = 0;
    let viaturas = 0;
    let fluvial = 0;
    let arcoFogo = 0;

    const hasDbEfetivo = Array.isArray(dbEfetivo) && dbEfetivo.length > 0;

    if (hasDbEfetivo) {
      dbEfetivo.forEach((r) => {
        const isCap = r.tipo === 'capital' || r.mun === 'Manaus';
        const isBase = r.tipo === 'base';
        const cbmamVal = Number(
          r.cbmam ?? r.serv_ord ?? r.servico ?? r.ord ?? 0
        );
        const op1 = Number(r.opamv || 0);
        const op2 = Number(r.opam_ref || 0);
        const incExtra =
          Number(r.inc1 || 0) + Number(r.inc2 || 0) + Number(r.inc3 || 0);
        const segVal = Number(r.seg || 0);
        const extMil = Number(r.cbmsp || 0) + Number(r.marinha || 0);
        const opMil = op1 + op2 + incExtra + segVal;
        const pf = Number(r.prevfogo || 0);
        const forcaNac = Number(r.fn || 0);
        const bMun = Number(r.brig_mun || 0);
        const bSema = Number(r.brig_semas || 0);

        if (efetivoMode === 'diario') {
          const rowTot =
            cbmamVal + opMil + extMil + pf + forcaNac + bMun + bSema;
          militares += cbmamVal + opMil + extMil;
          svOrd += cbmamVal;
          opamExtra += opMil;
          seg += segVal;
          prevfogo += pf;
          fn += forcaNac;
          brigadistas += bMun;
          brigadistasSema += bSema;
          if (isCap) capital += rowTot;
          else interior += rowTot;
        } else {
          const rowTot =
            (isBase ? cbmamVal : 0) +
            opMil +
            extMil +
            pf +
            forcaNac +
            bMun +
            bSema;
          militares += opMil + extMil;
          svOrd += cbmamVal;
          opamExtra += opMil;
          seg += segVal;
          prevfogo += pf;
          fn += forcaNac;
          brigadistas += bMun;
          brigadistasSema += bSema;
          if (isCap) capital += rowTot;
          else interior += rowTot;
        }
      });
    }

    tokens.forEach((t) => {
      const targetMuni = t.muni === 'Careiro' ? 'Careiro Castanho' : t.muni;
      const muniObj = AMAZONAS_DATA.municipalities.find(
        (m) => m.name === targetMuni
      );
      const isArco = muniObj?.in_arco_fogo;

      if (!Array.isArray(dbEfetivo) || dbEfetivo.length === 0) {
        if (
          t.type === 'serv_ord' ||
          t.type === 'efetivo_militar' ||
          t.type === 'efetivo' ||
          t.type === 'efetivo_opam'
        ) {
          const c = t.count || 10;
          militares += c;
          if (targetMuni === 'Manaus') capital += c;
          else interior += c;
          if (isArco) arcoFogo += c;
        } else if (t.type === 'efetivo_seg' || t.type === 'seg') {
          const c = t.count || 6;
          seg += c;
          militares += c;
          if (targetMuni === 'Manaus') capital += c;
          else interior += c;
          if (isArco) arcoFogo += c;
        } else if (t.type === 'efetivo_brigadista' || t.type === 'brigadista') {
          const c = t.count || 10;
          brigadistas += c;
          if (targetMuni === 'Manaus') capital += c;
          else interior += c;
          if (isArco) arcoFogo += c;
        } else if (t.type === 'efetivo_prevfogo' || t.type === 'prevfogo') {
          const c = t.count || 10;
          prevfogo += c;
          if (targetMuni === 'Manaus') capital += c;
          else interior += c;
          if (isArco) arcoFogo += c;
        } else if (t.type === 'efetivo_fn' || t.type === 'fn') {
          const c = t.count || 6;
          fn += c;
          if (targetMuni === 'Manaus') capital += c;
          else interior += c;
          if (isArco) arcoFogo += c;
        } else if (
          t.type === 'efetivo_brigadista_sema' ||
          t.type === 'brigadista_sema' ||
          t.type === 'brigadista_semais'
        ) {
          const c = t.count || 10;
          brigadistasSema += c;
          if (targetMuni === 'Manaus') capital += c;
          else interior += c;
          if (isArco) arcoFogo += c;
        }
      }

      if (t.type === 'air_tractor' || t.type === 'kc390') {
        asaFixa += 1;
        if (isArco) arcoFogo += 1;
      } else if (t.type === 'helicoptero') {
        rotativa += 1;
        if (isArco) arcoFogo += 1;
      } else if (
        t.type === 'vtr_abt' ||
        t.type === 'vtr_florestal' ||
        t.type === 'vtr_ur'
      ) {
        viaturas += 1;
        if (isArco) arcoFogo += 1;
      } else if (t.type === 'embarcacao') {
        fluvial += 1;
        if (isArco) arcoFogo += 1;
      }
    });

    const totalBrigadistas = brigadistas + brigadistasSema;
    const totalEfetivo = militares + prevfogo + fn + totalBrigadistas;

    return {
      efetivoMode,
      militares: hasDbEfetivo ? militares : militares || 85,
      svOrd: hasDbEfetivo ? svOrd : svOrd || 0,
      opamExtra: hasDbEfetivo ? opamExtra : opamExtra || 85,
      seg,
      brigadistas: hasDbEfetivo ? brigadistas : brigadistas || 222,
      brigadistasGerais: brigadistas,
      prevfogo: hasDbEfetivo ? prevfogo : prevfogo || 247,
      fn: hasDbEfetivo ? fn : fn || 35,
      brigadistasSema: hasDbEfetivo ? brigadistasSema : brigadistasSema || 153,
      totalBrigadistas: hasDbEfetivo
        ? totalBrigadistas
        : totalBrigadistas || 375,
      totalEfetivo: hasDbEfetivo ? totalEfetivo : totalEfetivo || 742,
      capital: hasDbEfetivo ? capital : capital || 105,
      interior: hasDbEfetivo ? interior : interior || 637,
      focosCombate: 14,
      asaFixa: asaFixa || 7,
      rotativa: rotativa || 3,
      viaturas: viaturas || 4,
      fluvial: fluvial || 1,
      arcoFogo,
    };
  }, [tokens, dbEfetivo, efetivoMode]);

  // Início do Drag a partir da Barra Lateral
  const handleDragStartToken = (e, tokenInfo) => {
    e.dataTransfer.setData('application/json', JSON.stringify(tokenInfo));
  };

  // Drop no Mapa
  const handleDropToken = (dropData) => {
    const newToken = {
      id: `tk-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      type: dropData.type,
      muni: dropData.muni,
      x: dropData.x,
      y: dropData.y,
      count: dropData.count,
      label: dropData.label || dropData.type,
    };
    setTokens((prev) => [...prev, newToken]);
  };

  // Mover Token já posicionado
  const handleMoveToken = (id, newX, newY) => {
    setTokens((prev) =>
      prev.map((t) => (t.id === id ? { ...t, x: newX, y: newY } : t))
    );
  };

  // Excluir Token
  const handleDeleteToken = (id) => {
    setTokens((prev) => prev.filter((t) => t.id !== id));
  };

  // Duplicar Token
  const handleDuplicateToken = (token) => {
    const duplicated = {
      ...token,
      id: `tk-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      x: token.x + 25,
      y: token.y + 25,
    };
    setTokens((prev) => [...prev, duplicated]);
  };

  // Salvar alterações de Token (via modal)
  const handleSaveTokenChanges = (updated) => {
    setTokens((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
  };

  // Adicionar Token via Drawer do Município
  const handleAddTokenToMuni = (muni, tokenInfo) => {
    const countInMuni = tokens.filter((t) => t.muni === muni.name).length;
    const offsetX = (countInMuni % 4) * 35 - 35;
    const offsetY = Math.floor(countInMuni / 4) * 35;

    const newToken = {
      id: `tk-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      type: tokenInfo.type,
      muni: muni.name,
      x: Math.round(muni.cx + offsetX),
      y: Math.round(muni.cy + offsetY),
      count: tokenInfo.count,
      label: tokenInfo.label || tokenInfo.type,
    };
    setTokens((prev) => [...prev, newToken]);
  };

  // Atualizar Status do Município
  const handleUpdateMuniStatus = (muniName, status) => {
    setMuniStatuses((prev) => ({ ...prev, [muniName]: status }));
  };

  // Atualizar Notas do Município
  const handleUpdateMuniNotes = (muniName, notes) => {
    setMuniNotes((prev) => ({ ...prev, [muniName]: notes }));
  };

  // NOVO: Gerar e Copiar Link com todo o Cenário Atual
  const handleShareLink = () => {
    const url = generateShareableUrl(tokens, muniStatuses, muniNotes);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard
        .writeText(url)
        .then(() => {
          window.history.replaceState(null, '', url);
        })
        .catch(() => {
          prompt('Copie o link abaixo para enviar para outro PC:', url);
        });
    } else {
      prompt('Copie o link abaixo para enviar para outro PC:', url);
    }
  };

  // Ação: Carregar Cenário Real (Foto)
  const handleLoadRealScenario = () => {
    if (
      window.confirm(
        'Deseja carregar a disposição oficial com Militares, Brigadistas e Prevfogo?'
      )
    ) {
      setTokens(INITIAL_REAL_SCENARIO);
      saveRemoteMapState({
        targetDate: selectedDate,
        tokens: INITIAL_REAL_SCENARIO,
        muniStatuses,
        muniNotes,
      });
    }
  };

  // Ação: Exportar Imagem 4K Executiva
  const handleExportImage = () => {
    exportSvgToPng(stats, selectedDate);
  };

  // Ação: Salvar Missão (Download JSON)
  const handleSaveMission = () => {
    const missionData = {
      title: 'Missão CBMAM Interior',
      date: new Date().toISOString(),
      tokens,
      muniStatuses,
      muniNotes,
    };
    const blob = new Blob([JSON.stringify(missionData, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `CBMAM_Missao_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Ação: Carregar Missão (Upload JSON)
  const handleLoadMission = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const parsed = JSON.parse(event.target.result);
        if (parsed.tokens && Array.isArray(parsed.tokens)) {
          setTokens(parsed.tokens);
          const nextStatuses = parsed.muniStatuses || muniStatuses;
          const nextNotes = parsed.muniNotes || muniNotes;

          if (parsed.muniStatuses) {
            setMuniStatuses(parsed.muniStatuses);
          }
          if (parsed.muniNotes) {
            setMuniNotes(parsed.muniNotes);
          }

          try {
            localStorage.setItem(
              STORAGE_KEY_TOKENS,
              JSON.stringify(parsed.tokens)
            );
            localStorage.setItem(
              STORAGE_KEY_STATUSES,
              JSON.stringify(nextStatuses)
            );
            localStorage.setItem(STORAGE_KEY_NOTES, JSON.stringify(nextNotes));
          } catch (storageErr) {
            console.warn('Erro ao salvar no localStorage:', storageErr);
          }

          // Grava imediatamente no Supabase
          saveRemoteMapState({
            tokens: parsed.tokens,
            muniStatuses: nextStatuses,
            muniNotes: nextNotes,
          });

          alert(
            'Missão carregada e salva permanentemente no Supabase e no dispositivo!'
          );
        } else {
          alert('Arquivo de missão inválido.');
        }
      } catch (err) {
        alert('Erro ao ler arquivo JSON.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  // Ação: Limpar Mapa
  const handleClearMap = () => {
    if (
      window.confirm(
        'Tem certeza de que deseja remover todas as viaturas e efetivo do mapa?'
      )
    ) {
      setTokens([]);
      saveRemoteMapState({
        tokens: [],
        muniStatuses,
        muniNotes,
      });
    }
  };

  // Ação: Salvar Efetivo modificado diretamente no canal correspondente ('total' ou 'diario')
  const handleSaveEfetivo = async (newEfetivo, modeOverride = null) => {
    const targetMode = modeOverride || efetivoMode;
    const targetDate =
      (targetMode === 'diario'
        ? dailyReportDate || selectedDate
        : selectedDate) || new Date().toISOString().split('T')[0];
    const res = await saveRemoteEfetivo(targetDate, newEfetivo, targetMode);
    if (res.ok) {
      if (targetMode === 'diario') {
        const normDaily = normalizeEfetivoDiario(newEfetivo);
        setDbEfetivoDiario(normDaily);
      } else {
        const normTot = harmonizeWithBenchmarks(newEfetivo);
        setDbEfetivoTotal(normTot);
        const efTokens = generateTokensFromEfetivo(normTot);
        if (efTokens && efTokens.length > 0) {
          setTokens((prev) => {
            const vtrs = prev.filter(
              (t) =>
                ![
                  'serv_ord',
                  'efetivo_militar',
                  'efetivo',
                  'efetivo_opam',
                  'prevfogo',
                  'efetivo_prevfogo',
                  'fn',
                  'efetivo_fn',
                  'brigadista',
                  'efetivo_brigadista',
                  'brigadista_sema',
                  'efetivo_brigadista_sema',
                ].includes(t.type)
            );
            return [...vtrs, ...efTokens];
          });
        }
      }
    }
    return res;
  };

  // Ação: Modo Tela Cheia
  const handleToggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  const handleEnterBriefingMode = () => {
    setIsBriefingMode(true);
    setSelectedMuniName(null);
    if (
      document.documentElement.requestFullscreen &&
      !document.fullscreenElement
    ) {
      document.documentElement.requestFullscreen().catch(() => {});
    }
  };

  const handleExitBriefingMode = () => {
    setIsBriefingMode(false);
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
  };

  return (
    <div className={`app-container ${isBriefingMode ? 'briefing-active' : ''}`}>
      {/* Modo Sala de Situação / Telão ou Cabeçalho Executivo */}
      {isBriefingMode ? (
        <BriefingOverlay
          stats={stats}
          selectedDate={
            efetivoMode === 'diario'
              ? dailyReportDate || selectedDate
              : selectedDate
          }
          efetivoMode={efetivoMode}
          onChangeEfetivoMode={setEfetivoMode}
          mapTheme={mapTheme}
          onChangeMapTheme={setMapTheme}
          onExportImage={handleExportImage}
          onExit={handleExitBriefingMode}
        />
      ) : (
        <Header
          stats={stats}
          efetivoMode={efetivoMode}
          onChangeEfetivoMode={setEfetivoMode}
          efetivoSummaryCounts={efetivoSummaryCounts}
          showEfetivo={showEfetivo}
          onToggleShowEfetivo={() => setShowEfetivo(!showEfetivo)}
          showViaturas={showViaturas}
          onToggleShowViaturas={() => setShowViaturas(!showViaturas)}
          showArcoDoFogo={showArcoDoFogo}
          onToggleArcoDoFogo={() => setShowArcoDoFogo(!showArcoDoFogo)}
          showLabels={showLabels}
          onToggleLabels={() => setShowLabels(!showLabels)}
          mapTheme={mapTheme}
          onChangeMapTheme={setMapTheme}
          onOpenRelatorio={() => setShowRelatorioModal(true)}
          onShareLink={handleShareLink}
          onLoadRealScenario={handleLoadRealScenario}
          onExportImage={handleExportImage}
          onSaveMission={handleSaveMission}
          onLoadMission={handleLoadMission}
          onClearMap={handleClearMap}
          onToggleFullscreen={handleToggleFullscreen}
          onEnterBriefingMode={handleEnterBriefingMode}
          isSidebarOpen={isSidebarOpen}
          onToggleSidebar={() => setIsSidebarOpen(!isSidebarOpen)}
          onOpenEfetivo={() => {
            setEfetivoEditMode(false);
            setShowEfetivoModal(true);
          }}
          onOpenEditEfetivo={() => {
            setEfetivoEditMode(true);
            setShowEfetivoModal(true);
          }}
          onOpenAeronaves={() => setShowAeronavesModal(true)}
          isHeaderOpen={isHeaderOpen}
          onToggleHeader={() => setIsHeaderOpen(!isHeaderOpen)}
          selectedDate={
            efetivoMode === 'diario'
              ? dailyReportDate || selectedDate
              : selectedDate
          }
        />
      )}

      {/* Espaço de Trabalho Tático */}
      <div className="app-workspace">
        {/* Barra Lateral: Hangar, Filtros e Mobilização (oculta no Modo Telão) */}
        {!isBriefingMode && (
          <TacticalSidebar
            isOpen={isSidebarOpen}
            onToggleSidebar={() => setIsSidebarOpen(!isSidebarOpen)}
            onDragStartToken={handleDragStartToken}
            selectedMuni={selectedMuni}
            onAddTokenToMuni={handleAddTokenToMuni}
            deployedMunis={deployedMunis}
            onSelectMuni={setSelectedMuniName}
            onOpenEfetivo={() => setShowEfetivoModal(true)}
            onOpenAeronaves={() => setShowAeronavesModal(true)}
            stats={stats}
            activeFilter={activeFilter}
            onChangeFilter={setActiveFilter}
          />
        )}

        {/* Mapa Operacional Central */}
        <OperationalMap
          placedTokens={tokens}
          dbEfetivo={dbEfetivo}
          efetivoMode={efetivoMode}
          selectedMuniName={selectedMuniName}
          onSelectMuni={setSelectedMuniName}
          onDropToken={handleDropToken}
          onMoveToken={handleMoveToken}
          onDeleteToken={handleDeleteToken}
          onEditToken={setEditingToken}
          showArcoDoFogo={showArcoDoFogo}
          setShowArcoDoFogo={setShowArcoDoFogo}
          showLabels={showLabels}
          setShowLabels={setShowLabels}
          showAllTokens={showAllTokens}
          setShowAllTokens={setShowAllTokens}
          showEfetivo={showEfetivo}
          setShowEfetivo={setShowEfetivo}
          showViaturas={showViaturas}
          setShowViaturas={setShowViaturas}
          mapTheme={mapTheme}
          setMapTheme={setMapTheme}
          activeFilter={activeFilter}
          isBriefingMode={isBriefingMode}
        />

        {/* Gaveta Lateral de Detalhes do Município Selecionado (Lazy) */}
        {selectedMuni && (
          <Suspense fallback={null}>
            <MunicipalityDrawer
              muni={selectedMuni}
              muniTokens={selectedMuniTokens}
              muniStatus={muniStatuses[selectedMuni.name] || 'normal'}
              onUpdateMuniStatus={handleUpdateMuniStatus}
              muniNotes={muniNotes[selectedMuni.name] || ''}
              onUpdateMuniNotes={handleUpdateMuniNotes}
              onAddToken={handleAddTokenToMuni}
              onRemoveToken={handleDeleteToken}
              onClose={() => setSelectedMuniName(null)}
              dbEfetivo={dbEfetivo}
              dbRecursos={dbRecursos}
              efetivoMode={efetivoMode}
            />
          </Suspense>
        )}
      </div>

      {/* Modais sob demanda (Code Splitting / Lazy Loading) */}
      <Suspense fallback={null}>
        {editingToken && (
          <TokenEditModal
            token={editingToken}
            onSave={handleSaveTokenChanges}
            onDelete={handleDeleteToken}
            onDuplicate={handleDuplicateToken}
            onClose={() => setEditingToken(null)}
          />
        )}

        {showRelatorioModal && (
          <RelatorioOficialModal
            tokens={tokens}
            dbEfetivo={dbEfetivo}
            dbEfetivoTotal={dbEfetivoTotal}
            dbEfetivoDiario={dbEfetivoDiario}
            efetivoMode={efetivoMode}
            onChangeEfetivoMode={setEfetivoMode}
            dbRecursos={dbRecursos}
            reportDate={
              efetivoMode === 'diario'
                ? dailyReportDate || selectedDate
                : selectedDate
            }
            stats={stats}
            muniStatuses={muniStatuses}
            muniNotes={muniNotes}
            onClose={() => setShowRelatorioModal(false)}
            onSelectMuni={(name) => {
              setSelectedMuniName(name);
              setShowRelatorioModal(false);
            }}
          />
        )}

        {showEfetivoModal && (
          <EfetivoModal
            onClose={() => setShowEfetivoModal(false)}
            dbEfetivo={dbEfetivo}
            dbEfetivoTotal={dbEfetivoTotal}
            dbEfetivoDiario={dbEfetivoDiario}
            efetivoMode={efetivoMode}
            onChangeEfetivoMode={setEfetivoMode}
            reportDate={
              efetivoMode === 'diario'
                ? dailyReportDate || selectedDate
                : selectedDate
            }
            initialEditMode={efetivoEditMode}
            onSaveEfetivo={handleSaveEfetivo}
            onSelectMuni={(name) => {
              setSelectedMuniName(name);
              setShowEfetivoModal(false);
            }}
          />
        )}

        {showAeronavesModal && (
          <AeronavesModal
            onClose={() => setShowAeronavesModal(false)}
            onSelectMuni={(name) => {
              setSelectedMuniName(name);
              setShowAeronavesModal(false);
            }}
          />
        )}
      </Suspense>
    </div>
  );
}
