import { BookOpen, CircuitBoard, FlaskConical, Gamepad2, Plane, Warehouse } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ViewId } from '../state/AppContext';

export const WORKSPACES: { id: ViewId; label: string; hint: string; icon: ReactNode; key: string }[] = [
  { id: 'flight', label: 'Flight Deck', hint: '3D simulator & game', icon: <Plane size={17} />, key: '1' },
  { id: 'hangar', label: 'Drone Hangar', hint: 'Fleet & comparator', icon: <Warehouse size={17} />, key: '2' },
  {
    id: 'blueprint',
    label: 'Blueprint & PCB',
    hint: 'Wiring, PCB, BOM, code',
    icon: <CircuitBoard size={17} />,
    key: '3',
  },
  { id: 'physics', label: 'Physics & Lab', hint: 'Equations, tuning, FFT', icon: <FlaskConical size={17} />, key: '4' },
  { id: 'learn', label: 'Learning Hub', hint: 'Concepts & guides', icon: <BookOpen size={17} />, key: '5' },
  { id: 'controller', label: 'Controller Studio', hint: 'PS5 / Xbox & rates', icon: <Gamepad2 size={17} />, key: '6' },
];
