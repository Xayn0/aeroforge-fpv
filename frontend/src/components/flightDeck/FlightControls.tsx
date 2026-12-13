/** Floating buttons on the right of the flight view: OSD style, camera, reset, fullscreen, quick tune. */
import { Maximize2, Monitor, RotateCcw, SlidersHorizontal, Video } from 'lucide-react';
import type { CameraMode, OsdStyle } from '../../types/drone';
import { CAMERA_ORDER, OSD_ORDER } from './tune';

interface Props {
  osd: OsdStyle;
  setOsd: (o: OsdStyle) => void;
  cameraMode: CameraMode;
  setCameraMode: (m: CameraMode) => void;
  doReset: () => void;
  fullscreen: boolean;
  toggleFullscreen: () => void;
  drawerOpen: boolean;
  setDrawerOpen: (f: (open: boolean) => boolean) => void;
}

export function FlightControls({
  osd,
  setOsd,
  cameraMode,
  setCameraMode,
  doReset,
  fullscreen,
  toggleFullscreen,
  drawerOpen,
  setDrawerOpen,
}: Props) {
  return (
    <div className="absolute right-3 top-[132px] z-10 flex flex-col gap-1.5">
      <button
        type="button"
        className="btn btn-sm card-glass"
        onClick={() => setOsd(OSD_ORDER[(OSD_ORDER.indexOf(osd) + 1) % OSD_ORDER.length])}
        title="Cycle OSD style"
      >
        <Monitor size={13} />
        OSD · {osd}
      </button>
      <button
        type="button"
        className="btn btn-sm card-glass"
        onClick={() => setCameraMode(CAMERA_ORDER[(CAMERA_ORDER.indexOf(cameraMode) + 1) % CAMERA_ORDER.length])}
        title="Cycle camera (C)"
      >
        <Video size={13} />
        {cameraMode.toUpperCase()}
      </button>
      <button type="button" className="btn btn-sm card-glass" onClick={doReset} title="Reset drone (R)">
        <RotateCcw size={13} />
        Reset
      </button>
      <button type="button" className="btn btn-sm card-glass" onClick={toggleFullscreen} title="Fullscreen">
        <Maximize2 size={13} />
        {fullscreen ? 'Exit' : 'Fullscreen'}
      </button>
      <button
        type="button"
        className="btn btn-sm btn-primary"
        onClick={() => setDrawerOpen((o) => !o)}
        aria-expanded={drawerOpen}
      >
        <SlidersHorizontal size={13} />
        Quick tune
      </button>
    </div>
  );
}
