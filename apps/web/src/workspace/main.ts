import './workspace.css';
import { Workspace } from './app';

const ws = new Workspace(document.getElementById('app')!);
(window as unknown as { __ws: unknown }).__ws = ws.debug;
