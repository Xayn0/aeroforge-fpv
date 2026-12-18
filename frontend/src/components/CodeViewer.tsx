import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, FileCode2, RefreshCw } from 'lucide-react';
import type { DroneSpec, FirmwarePayload } from '../types/drone';
import { fetchFirmware } from '../api/client';
import { COLORS, Spinner, downloadText } from '../lib/ui';

interface Tok {
  cls: string;
  text: string;
}

const CPP_KW = new Set([
  'if',
  'else',
  'for',
  'while',
  'do',
  'switch',
  'case',
  'break',
  'continue',
  'return',
  'static',
  'const',
  'volatile',
  'inline',
  'struct',
  'enum',
  'typedef',
  'class',
  'public',
  'private',
  'new',
  'delete',
  'true',
  'false',
  'HIGH',
  'LOW',
  'INPUT',
  'OUTPUT',
  'INPUT_PULLUP',
  'default',
  'sizeof',
  'constexpr',
  'namespace',
  'using',
  'unsigned',
  'signed',
]);
const CPP_TY = new Set([
  'void',
  'int',
  'long',
  'short',
  'float',
  'double',
  'char',
  'bool',
  'byte',
  'boolean',
  'word',
  'String',
  'size_t',
  'uint8_t',
  'uint16_t',
  'uint32_t',
  'int8_t',
  'int16_t',
  'int32_t',
  'uint64_t',
  'int64_t',
]);
const CLI_CMD = new Set([
  'set',
  'feature',
  'serial',
  'save',
  'resource',
  'map',
  'aux',
  'beeper',
  'dump',
  'diff',
  'defaults',
  'board_name',
  'manufacturer_id',
  'mixer',
  'rxrange',
  'adjrange',
  'rateprofile',
  'profile',
  'vtx',
  'vtxtable',
  'led',
  'dshotprog',
  'name',
  'timer',
  'dma',
  'get',
  'status',
  'version',
  'motor',
  'smix',
  'mmix',
  'osd_layout',
  'bind_rx',
  'batch',
]);

function tokenize(code: string, lang: 'cpp' | 'cli'): Tok[] {
  const out: Tok[] = [];
  const re =
    lang === 'cpp'
      ? /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(^[ \t]*#[ \t]*\w+)|(\b0[xX][0-9a-fA-F]+\b|\b\d+(?:\.\d+)?(?:[eE][-+]?\d+)?[fFuUlL]*\b)|(\b[A-Za-z_]\w*\b)/gm
      : /(#[^\n]*)|("(?:\\.|[^"\\\n])*")|()|(-?\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_][\w-]*\b)/gm;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code)) !== null) {
    if (m.index > last) out.push({ cls: '', text: code.slice(last, m.index) });
    let cls = '';
    if (m[1]) cls = 'tok-cm';
    else if (m[2]) cls = 'tok-str';
    else if (m[3]) cls = 'tok-pp';
    else if (m[4]) cls = 'tok-num';
    else if (m[5]) {
      const w = m[5];
      if (lang === 'cpp') {
        if (CPP_KW.has(w)) cls = 'tok-kw';
        else if (CPP_TY.has(w)) cls = 'tok-ty';
        else if (code[m.index + w.length] === '(') cls = 'tok-fn';
        else if (/^[A-Z][A-Z0-9_]{2,}$/.test(w)) cls = 'tok-num';
      } else if (CLI_CMD.has(w)) cls = 'tok-cli';
    }
    out.push({ cls, text: m[0] });
    last = m.index + m[0].length;
    if (m[0].length === 0) re.lastIndex++;
  }
  if (last < code.length) out.push({ cls: '', text: code.slice(last) });
  return out;
}

function toLines(tokens: Tok[]): Tok[][] {
  const lines: Tok[][] = [[]];
  for (const t of tokens) {
    const parts = t.text.split('\n');
    parts.forEach((p, i) => {
      if (i > 0) lines.push([]);
      if (p) lines[lines.length - 1].push({ cls: t.cls, text: p });
    });
  }
  return lines;
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok: boolean;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

export default function CodeViewer({ drone }: { drone: DroneSpec }) {
  const [payload, setPayload] = useState<FirmwarePayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchFirmware(drone.id)
      .then((p) => {
        if (!cancelled) setPayload(p);
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setPayload(null);
          setError(e instanceof Error ? e.message : 'Could not load firmware');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [drone.id, tick]);

  const lang = payload?.language ?? drone.firmware_language;
  const lines = useMemo(() => (payload ? toLines(tokenize(payload.content, lang)) : []), [payload, lang]);

  const onCopy = async () => {
    if (!payload) return;
    if (await copyToClipboard(payload.content)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }
  };

  return (
    <div className="flex h-full min-h-[480px] flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b px-4 py-2.5" style={{ borderColor: COLORS.line }}>
        <FileCode2 size={16} className="text-[#22d3ee]" />
        <div className="min-w-0">
          <div className="mono truncate text-[13px] font-semibold text-[#f1f5f9]">
            {payload?.filename ?? drone.firmware_filename}
          </div>
          <div className="truncate text-[11.5px] text-[#94a3b8]">{payload?.title ?? 'Firmware'}</div>
        </div>
        <span className={`badge ${lang === 'cpp' ? 'badge-amber' : 'badge-cyan'}`}>
          {lang === 'cpp' ? 'Arduino C++ (.ino)' : 'Betaflight CLI (.txt)'}
        </span>
        {payload && <span className="num text-[11.5px] text-[#64748b]">{lines.length} lines</span>}
        <div className="ml-auto flex items-center gap-2">
          <button type="button" className="btn btn-sm" disabled={!payload} onClick={onCopy}>
            {copied ? <Check size={13} className="text-[#10b981]" /> : <Copy size={13} />}
            {copied ? 'Copied' : 'Copy'}
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={!payload}
            onClick={() => payload && downloadText(payload.filename, payload.content)}
          >
            <Download size={13} />
            Download {lang === 'cpp' ? '.ino' : '.txt'}
          </button>
        </div>
      </div>

      <div className="border-b px-4 py-2 text-[11.5px] text-[#fbbf24]" style={{ borderColor: COLORS.line }}>
        {lang === 'cpp'
          ? 'Generated from the default tune. It compiles for the Arduino Nano but has not been run on hardware: bench-test with props off.'
          : 'Generated in Betaflight 4.5 CLI syntax from the default tune, not exported from a real flight controller. Back up your own diff and review every line before pasting.'}
      </div>
      <div className="relative min-h-0 flex-1 overflow-auto" style={{ background: '#0a0f1a' }}>
        {loading && (
          <div className="p-6">
            <Spinner label="Loading firmware…" />
          </div>
        )}
        {error && !loading && (
          <div className="flex flex-col items-start gap-3 p-6">
            <div className="text-[13px] text-[#fda4af]">Firmware could not be loaded: {error}</div>
            <div className="text-[12px] text-[#94a3b8]">
              The backend serves firmware at /api/drones/{drone.id}/firmware — make sure it is running.
            </div>
            <button type="button" className="btn btn-sm" onClick={() => setTick((n) => n + 1)}>
              <RefreshCw size={12} />
              Retry
            </button>
          </div>
        )}
        {payload && !loading && (
          <pre className="code-block m-0 min-w-max py-3">
            {lines.map((ln, i) => (
              <div key={i} className="flex hover:bg-[rgba(148,163,184,0.05)]">
                <span
                  className="num sticky left-0 w-12 shrink-0 select-none pr-3 text-right text-[#475569]"
                  style={{ background: '#0a0f1a' }}
                >
                  {i + 1}
                </span>
                <code className="pr-6">
                  {ln.length === 0
                    ? ' '
                    : ln.map((t, j) =>
                        t.cls ? (
                          <span key={j} className={t.cls}>
                            {t.text}
                          </span>
                        ) : (
                          <span key={j}>{t.text}</span>
                        ),
                      )}
                </code>
              </div>
            ))}
          </pre>
        )}
      </div>
    </div>
  );
}
