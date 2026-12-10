import './style.css';
import { App } from './app';

const app = new App(document.getElementById('app')!);
(window as unknown as { __app: unknown }).__app = app.debug;
