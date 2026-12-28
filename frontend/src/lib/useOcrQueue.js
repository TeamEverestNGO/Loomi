import { useCallback, useEffect, useRef, useState } from 'react';
import { isAudioOrVideoFile as isAudioFile } from './mediaFiles';
import { startProgressPoll, submitMessageWithPolling } from '../components/chat/chatUtils';

const MAX_PARALLEL = 3;

export const DEFAULT_MODELS = [
  { id: 'chandra', label: 'Chandra 2', online: true },
];

export const DEFAULT_AUDIO_MODELS = [
  { id: 'large-v3-turbo', label: 'Whisper Large v3 Turbo (Fast EN + TA)' },
  { id: 'large-v3', label: 'Whisper Large v3 (Max Accuracy EN + TA)' },
  { id: 'medium', label: 'Whisper Medium' },
];

const PREFS = {
  audioModel: 'chandra.audioModel.v1',
  audioLang: 'chandra.audioLang.v1',
  textModel: 'chandra.textModel.v1',
  webSearch: 'chandra.webSearch.v1',
  mcpIds: 'chandra.mcpIds.v1',
};
const readPref = (key, fallback) => {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v;
  } catch {
    return fallback;
  }
};
const writePref = (key, val) => {
  try { localStorage.setItem(key, String(val)); } catch {}
};

export function useOcrQueue() {
  const [models, setModels] = useState(DEFAULT_MODELS);
  const [audioModels, setAudioModels] = useState(DEFAULT_AUDIO_MODELS);
  const [audioModel, setAudioModel] = useState(() => readPref(PREFS.audioModel, 'large-v3-turbo'));
  const [audioLang, setAudioLang] = useState(() => readPref(PREFS.audioLang, 'auto'));
  const [textModels, setTextModels] = useState([]);
  const [skilledModels, setSkilledModels] = useState([]);
  const [dots, setDots] = useState([]);
  const [mcpConnectors, setMcpConnectors] = useState([]);
  const [selectedMcpIds, setSelectedMcpIds] = useState(() => {
    try {
      const parsed = JSON.parse(readPref(PREFS.mcpIds, '[]'));
      return Array.isArray(parsed) ? parsed.filter((x) => Number.isFinite(Number(x))).map(Number) : [];
    } catch {
      return [];
    }
  });
  const [textModel, setTextModel] = useState(() => readPref(PREFS.textModel, ''));
  const [webSearch, setWebSearch] = useState(false);
  const compareMode = false;
  const setCompareMode = useCallback(() => {}, []);
  const [activeModelIds] = useState(['chandra']);
  const [jobs, setJobs] = useState([]); // newest first
  const startedRuns = useRef(new Set()); // `${jobId}:${modelId}`
  const nextId = useRef(1);
  const textModelsRef = useRef([]);

  useEffect(() => { textModelsRef.current = textModels; }, [textModels]);
  useEffect(() => { writePref(PREFS.audioModel, audioModel); }, [audioModel]);
  useEffect(() => { writePref(PREFS.audioLang, audioLang); }, [audioLang]);
  useEffect(() => { if (textModel) writePref(PREFS.textModel, textModel); }, [textModel]);
  useEffect(() => { writePref(PREFS.mcpIds, JSON.stringify(selectedMcpIds)); }, [selectedMcpIds]);

  const refreshMcp = useCallback(() => {
    fetch('/api/mcp')
      .then((r) => (r.ok ? r.json() : []))
      .then((list) => {
        if (!Array.isArray(list)) return;
        setMcpConnectors(list);
        setSelectedMcpIds((prev) => prev.filter((id) => list.some((c) => c.id === id && c.enabled !== false)));
      })
      .catch(() => {});
  }, []);

  const refreshSkills = useCallback(() => {
    fetch('/api/skills')
      .then((r) => (r.ok ? r.json() : []))
      .then((list) => {
        if (!Array.isArray(list)) return;
        setSkilledModels(list);
        setTextModel((prev) => {
          if (prev.startsWith('skill:')) {
            const sid = Number(prev.split(':')[1]);
            if (!list.some((s) => s.id === sid)) return textModelsRef.current[0]?.id || '';
          }
          return prev;
        });
      })
      .catch(() => {});
  }, []);

  const refreshDots = useCallback(() => {
    fetch('/api/dots')
      .then((r) => (r.ok ? r.json() : []))
      .then((list) => {
        if (!Array.isArray(list)) return;
        setDots(list);
        setTextModel((prev) => {
          if (prev.startsWith('dot:')) {
            const did = Number(prev.split(':')[1]);
            if (!list.some((d) => d.id === did)) return textModelsRef.current[0]?.id || '';
          }
          return prev;
        });
      })
      .catch(() => {});
  }, []);

  const refreshTextModels = useCallback(() => {
    fetch('/api/text-models')
      .then((r) => (r.ok ? r.json() : []))
      .then((list) => {
        if (Array.isArray(list) && list.length > 0) {
          setTextModels(list);
          setTextModel((prev) => {
            if (prev && (prev.startsWith('skill:') || prev.startsWith('dot:') || list.some((m) => m.id === prev))) return prev;
            return list[0].id;
          });
        }
      })
      .catch(() => {});
  }, []);

  // Fetch available text models (Ollama + cloud), audio models & user skilled models
  useEffect(() => {
    refreshTextModels();
    refreshSkills();
    refreshDots();
    refreshMcp();
    fetch('/api/audio-models')
      .then((r) => (r.ok ? r.json() : []))
      .then((list) => { if (Array.isArray(list) && list.length) setAudioModels(list); })
      .catch(() => {});
  }, [refreshTextModels, refreshSkills, refreshDots, refreshMcp]);

  // Fetch available models from backend
  useEffect(() => {
    let unmounted = false;
    const fetchModels = async () => {
      try {
        const res = await fetch('/api/models');
        if (res.ok) {
          const list = await res.json();
          if (!unmounted && Array.isArray(list) && list.length > 0) {
            setModels(list);
          }
        }
      } catch {}
    };

    fetchModels();
    const interval = setInterval(fetchModels, 8000);
    return () => {
      unmounted = true;
      clearInterval(interval);
    };
  }, []);

  // Update a specific model run for a job
  const patchRun = useCallback((jobId, modelId, patch) => {
    setJobs((prev) =>
      prev.map((j) => {
        if (j.id !== jobId) return j;
        const currentRun = j.runs[modelId] || { status: 'queued', text: '', elapsed: 0 };
        return {
          ...j,
          runs: {
            ...j.runs,
            [modelId]: { ...currentRun, ...patch },
          },
        };
      })
    );
  }, []);

  // Set reference (ground truth correct text) for a job
  const setReference = useCallback((jobId, text) => {
    setJobs((prev) =>
      prev.map((j) => {
        if (j.id !== jobId) return j;
        try {
          if (j.file?.name) {
            localStorage.setItem(`ocr-ref-${j.file.name}`, text);
          }
        } catch {}
        return { ...j, reference: text };
      })
    );
  }, []);

  // Add uploaded files to queue as one unified message job
  const add = useCallback(
    (files, opts = {}) => {
      const prompt = typeof opts?.prompt === 'string' ? opts.prompt.trim() : '';
      const chosenTextModel = opts?.textModel || textModel;
      const useWeb = opts?.webSearch ?? webSearch;
      const chosenMcpIds = Array.isArray(opts?.mcpIds) ? opts.mcpIds : selectedMcpIds;
      const chosenAudioModel = opts?.audioModel || audioModel;
      const chosenAudioLang = opts?.audioLang || audioLang;
      const fileList = [...(files || [])];
      if (!fileList.length) return [];

      const allAudio = fileList.every(isAudioFile);
      const kind = prompt ? 'answer' : allAudio ? 'transcript' : 'extraction';
      const imageUrls = fileList.filter((f) => f.type?.startsWith('image/')).map((f) => URL.createObjectURL(f));
      const mediaUrls = fileList.filter(isAudioFile).map((f) => URL.createObjectURL(f));
      let initialRef = '';
      if (fileList.length === 1) {
        try {
          initialRef = localStorage.getItem(`ocr-ref-${fileList[0].name}`) || '';
        } catch {}
      }

      const job = {
        id: nextId.current++,
        kind,
        file: fileList.length > 1
          ? {
              name: `${fileList[0].name} (+${fileList.length - 1} more)`,
              size: fileList.reduce((acc, f) => acc + (f.size || 0), 0),
              type: fileList[0].type || 'application/octet-stream',
            }
          : fileList[0],
        files: fileList,
        isAudio: allAudio && !prompt,
        audioModel: chosenAudioModel,
        audioLang: chosenAudioLang,
        prompt,
        textModel: chosenTextModel,
        webSearch: !!useWeb,
        generateImage: !!opts.generateImage,
        imageLayout: opts.imageLayout || undefined,
        imageFile: opts.imageFile || null,
        url: opts.imageFile ? URL.createObjectURL(opts.imageFile) : null,
        mcpIds: chosenMcpIds,
        reference: initialRef,
        url: mediaUrls[0] || imageUrls[0] || null,
        mediaUrls,
        imageUrls,
        runs: {
          main: { status: 'queued', text: '', elapsed: 0, took: null, error: null },
        },
      };
      setJobs((prev) => [job, ...prev]);
      return [job.id];
    },
    [textModel, webSearch, audioModel, audioLang, selectedMcpIds]
  );

  // Add a standalone text-only chat (no file upload) and return its job id immediately so UI opens ChatView right away.
  const addTextChat = useCallback(
    (prompt, opts = {}) => {
      const q = (prompt || '').trim();
      if (!q) return null;
      const id = nextId.current++;
      const chosenModel = opts.textModel || textModel;
      const useWeb = opts.webSearch ?? webSearch;
      const chosenMcpIds = Array.isArray(opts.mcpIds) ? opts.mcpIds : selectedMcpIds;
      const t0 = Date.now();

      const job = {
        id,
        kind: 'answer',
        isTextChat: true,
        prompt: q,
        textModel: chosenModel,
        webSearch: !!useWeb,
        generateImage: !!opts.generateImage,
        imageLayout: opts.imageLayout || undefined,
        imageFile: opts.imageFile || null,
        url: opts.imageFile ? URL.createObjectURL(opts.imageFile) : null,
        mcpIds: chosenMcpIds,
        file: { name: q.slice(0, 42) + (q.length > 42 ? '…' : ''), size: 0, type: 'text/plain' },
        reference: '',
        url: null,
        runs: {
          main: {
            status: 'queued',
            label: '',
            text: '',
            sources: [],
            steps: [],
            t0,
            elapsed: 0,
            took: null,
            error: null,
          },
        },
      };
      setJobs((prev) => [job, ...prev]);
      return id;
    },
    [textModel, webSearch, selectedMcpIds]
  );

  // Add pre-configured sample document with multiple runs
  const addSample = useCallback(
    (sample) => {
      const id = nextId.current++;
      const runs = {};

      if (compareMode) {
        if (sample.runs) {
          Object.entries(sample.runs).forEach(([mId, run]) => {
            runs[mId] = {
              status: 'done',
              text: run.text || '',
              took: run.took || '1.2',
              elapsed: 1,
              error: null,
            };
          });
        } else {
          runs.chandra = { status: 'done', text: sample.output, took: '1.2', elapsed: 1 };
          runs.dots = { status: 'done', text: sample.dotsOutput || sample.output, took: '1.8', elapsed: 1 };
          runs.qwen = { status: 'done', text: sample.qwenOutput || sample.output, took: '1.5', elapsed: 1 };
        }
      } else {
        // Chandra 2 only
        const chandraText = sample.runs?.chandra?.text || sample.output || '';
        runs.chandra = {
          status: 'done',
          text: chandraText,
          took: sample.runs?.chandra?.took || '1.2',
          elapsed: 1,
          error: null,
        };
      }

      const job = {
        id,
        file: { name: sample.name, size: 142000, type: 'image/png' },
        reference: sample.reference || '',
        url: sample.url,
        isSample: true,
        runs,
      };

      setJobs((prev) => [job, ...prev]);
      return id;
    },
    [compareMode]
  );

  const runTextChat = useCallback(
    async (job, runId, t0, runKey) => {
      const progress = startProgressPoll('c', (steps) => patchRun(job.id, runId, { steps }));
      patchRun(job.id, runId, { status: 'running', t0, elapsed: 0, steps: [] });
      try {
        let res;
        if (job.imageFile) {
          const fd = new FormData();
          fd.append('image', job.imageFile);
          fd.append('prompt', job.prompt);
          if (job.imageLayout) fd.append('layout', job.imageLayout);
          fd.append('progress_id', progress.id);
          res = await fetch('/api/pictures/edit', { method: 'POST', body: fd });
        } else {
          res = await fetch('/api/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              context: '',
              question: job.prompt,
              model: job.textModel || undefined,
              web_search: !!job.webSearch,
              generate_image: !!job.generateImage,
              image_layout: job.imageLayout || undefined,
              mcp_ids: job.mcpIds?.length ? job.mcpIds : undefined,
              progress_id: progress.id,
            }),
          });
        }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || data.error || res.statusText);
        const finalSteps = (Array.isArray(data.steps) && data.steps.length ? data.steps : null) || (await progress.stop());
        patchRun(job.id, runId, {
          status: 'done',
          label: data.model || job.textModel,
          text: data.text || '',
          sources: data.sources || [],
          ...(finalSteps ? { steps: finalSteps } : {}),
          totalTokens: data.tokens || 0,
          took: (data.took ?? (Date.now() - t0) / 1000).toString(),
        });
        if (data.extraction_id) {
          setJobs((prev) => prev.map((j) => (j.id === job.id ? { ...j, extractionId: data.extraction_id } : j)));
          window.dispatchEvent(new Event('chandra:refresh-history'));
        }
        refreshTextModels();
      } catch (e) {
        await progress.stop();
        patchRun(job.id, runId, { status: 'error', error: e.message || 'Request failed' });
      } finally {
        startedRuns.current.delete(runKey);
      }
    },
    [patchRun, refreshTextModels]
  );

  // Run a single model inference request for a job
  const runModel = useCallback(
    async (job, runId) => {
      const runKey = `${job.id}:${runId}`;
      const t0 = Date.now();
      if (job.isTextChat) return runTextChat(job, runId, t0, runKey);

      const progress = startProgressPoll('m', (steps) => patchRun(job.id, runId, { steps }));
      patchRun(job.id, runId, { status: 'running', t0, elapsed: 0, steps: [] });
      try {
        const fd = new FormData();
        (job.files || [job.file]).forEach((f) => fd.append('files', f));
        if (job.prompt) fd.append('message', job.prompt);
        if (job.textModel) fd.append('text_model', job.textModel);
        if (job.webSearch) fd.append('web_search', 'true');
        if (job.extractionId) fd.append('extraction_id', String(job.extractionId));
        if (job.mcpIds?.length) fd.append('mcp_ids', JSON.stringify(job.mcpIds));
        fd.append('audio_model', job.audioModel || 'large-v3-turbo');
        fd.append('audio_language', job.audioLang || 'auto');

        const data = await submitMessageWithPolling(fd, progress.id, (steps) => patchRun(job.id, runId, { steps }));
        const steps = (Array.isArray(data.steps) && data.steps.length ? data.steps : null) || (await progress.stop());

        patchRun(job.id, runId, {
          status: 'done',
          text: data.text || '',
          label: data.model,
          totalTokens: data.tokens || 0,
          sources: data.sources || [],
          ...(steps ? { steps } : {}),
          took: String(data.took ?? (Date.now() - t0) / 1000),
        });
        setJobs((prev) => prev.map((j) => (
          j.id === job.id
            ? { ...j, extractionId: data.extraction_id, kind: data.kind, attachments: data.attachments }
            : j
        )));
        window.dispatchEvent(new Event('chandra:refresh-history'));
      } catch (e) {
        await progress.stop();
        patchRun(job.id, runId, {
          status: 'error',
          error: e.message || 'Something went wrong. Please try again.',
        });
      } finally {
        startedRuns.current.delete(runKey);
      }
    },
    [patchRun, runTextChat]
  );

  // Queue scheduler: runs queued model jobs up to MAX_PARALLEL
  useEffect(() => {
    let runningCount = 0;
    jobs.forEach((j) => {
      Object.values(j.runs).forEach((r) => {
        if (r.status === 'running') runningCount++;
      });
    });

    let availableSlots = MAX_PARALLEL - runningCount;
    if (availableSlots <= 0) return;

    // Iterate jobs oldest first
    const reversed = [...jobs].reverse();
    for (const j of reversed) {
      if (availableSlots <= 0) break;
      for (const [modelId, run] of Object.entries(j.runs)) {
        if (availableSlots <= 0) break;
        const key = `${j.id}:${modelId}`;
        if (run.status === 'queued' && !startedRuns.current.has(key)) {
          startedRuns.current.add(key);
          availableSlots--;
          runModel(j, modelId);
        }
      }
    }
  }, [jobs, runModel]);

  // Elapsed-time ticker for running model jobs
  useEffect(() => {
    const t = setInterval(() => {
      setJobs((prev) => {
        const hasRunning = prev.some((j) =>
          Object.values(j.runs).some((r) => r.status === 'running')
        );
        if (!hasRunning) return prev;

        return prev.map((j) => {
          let modified = false;
          const nextRuns = { ...j.runs };
          Object.entries(j.runs).forEach(([mId, r]) => {
            if (r.status === 'running' && r.t0) {
              modified = true;
              nextRuns[mId] = {
                ...r,
                elapsed: Math.round((Date.now() - r.t0) / 1000),
              };
            }
          });
          return modified ? { ...j, runs: nextRuns } : j;
        });
      });
    }, 1000);

    return () => clearInterval(t);
  }, []);

  const retry = useCallback((jobId, modelId = null) => {
    setJobs((prev) =>
      prev.map((j) => {
        if (j.id !== jobId) return j;
        const nextRuns = { ...j.runs };
        if (modelId && nextRuns[modelId]) {
          startedRuns.current.delete(`${jobId}:${modelId}`);
          nextRuns[modelId] = { ...nextRuns[modelId], status: 'queued', error: null };
        } else {
          Object.keys(nextRuns).forEach((mId) => {
            startedRuns.current.delete(`${jobId}:${mId}`);
            nextRuns[mId] = { ...nextRuns[mId], status: 'queued', error: null };
          });
        }
        return { ...j, runs: nextRuns };
      })
    );
  }, []);

  const revokeJobUrls = (j) => {
    if (!j || j.isSample) return;
    new Set([j.url, ...(j.imageUrls || []), ...(j.mediaUrls || [])].filter(Boolean))
      .forEach((u) => URL.revokeObjectURL(u));
  };

  const remove = useCallback((id) => {
    setJobs((prev) => {
      revokeJobUrls(prev.find((x) => x.id === id));
      return prev.filter((x) => x.id !== id);
    });
  }, []);

  const clearAll = useCallback(() => {
    setJobs((prev) => {
      prev.forEach(revokeJobUrls);
      return [];
    });
  }, []);

  const clearDone = useCallback(() => {
    setJobs((prev) => {
      prev.forEach((j) => {
        if (Object.values(j.runs).every((r) => r.status === 'done')) revokeJobUrls(j);
      });
      return prev.filter(
        (j) => !Object.values(j.runs).every((r) => r.status === 'done')
      );
    });
  }, []);

  return {
    jobs,
    models,
    audioModels,
    audioModel,
    setAudioModel,
    audioLang,
    setAudioLang,
    textModels,
    refreshTextModels,
    skilledModels,
    refreshSkills,
    dots,
    refreshDots,
    mcpConnectors,
    refreshMcp,
    selectedMcpIds,
    setSelectedMcpIds,
    textModel,
    setTextModel,
    webSearch,
    setWebSearch,
    compareMode,
    setCompareMode,
    activeModelIds,
    add,
    addTextChat,
    addSample,
    setReference,
    retry,
    remove,
    clearAll,
    clearDone,
  };
}
