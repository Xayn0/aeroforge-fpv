import { ExternalLink } from 'lucide-react';
import { useApp } from '../../state/AppContext';
import { Panel } from '../../lib/ui';

/* ─────────────── 6. Resources ─────────────── */

const RESOURCES: { title: string; url: string; blurb: string }[] = [
  {
    title: 'Betaflight Wiki',
    url: 'https://betaflight.com/docs/wiki',
    blurb: 'Official docs: setup, PID tuning, filters, OSD.',
  },
  {
    title: 'Oscar Liang',
    url: 'https://oscarliang.com',
    blurb: 'The most thorough build, tuning and gear guides on the web.',
  },
  {
    title: 'ExpressLRS',
    url: 'https://www.expresslrs.org',
    blurb: 'Official ELRS docs: flashing, binding, packet-rate tables.',
  },
  {
    title: 'Arduino Docs',
    url: 'https://docs.arduino.cc',
    blurb: 'Language reference and board guides for the NanoBuzz DIY.',
  },
  {
    title: 'Joshua Bardwell',
    url: 'https://www.youtube.com/@JoshuaBardwell',
    blurb: 'Deep, honest FPV tutorials — tuning and troubleshooting.',
  },
  {
    title: 'Chris Rosser',
    url: 'https://www.youtube.com/@ChrisRosser',
    blurb: 'Beginner-friendly builds and flight tips.',
  },
];

export function ResourcesSection() {
  const { drone } = useApp();
  return (
    <Panel title="6 · Keep learning" bodyClassName="p-4">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {RESOURCES.map((r) => (
          <a
            key={r.url}
            href={r.url}
            target="_blank"
            rel="noopener noreferrer"
            className="card block p-3 transition-colors hover:border-[rgba(34,211,238,0.5)]"
          >
            <div className="flex items-center justify-between text-[13.5px] font-semibold text-[#f1f5f9]">
              {r.title}
              <ExternalLink size={12} className="text-[#64748b]" />
            </div>
            <div className="mt-0.5 text-[12px] text-[#94a3b8]">{r.blurb}</div>
          </a>
        ))}
      </div>
      {drone && drone.resources.length > 0 && (
        <>
          <div className="panel-title mb-2 mt-5">Specific to {drone.name}</div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {drone.resources.map((r) => (
              <a
                key={r.url}
                href={r.url}
                target="_blank"
                rel="noopener noreferrer"
                className="card block p-3 hover:border-[rgba(34,211,238,0.5)]"
              >
                <div className="flex items-center justify-between text-[13px] font-semibold text-[#f1f5f9]">
                  {r.title}
                  <span className="badge">{r.kind}</span>
                </div>
                <div className="mt-0.5 text-[12px] text-[#94a3b8]">{r.description}</div>
              </a>
            ))}
          </div>
        </>
      )}
    </Panel>
  );
}
