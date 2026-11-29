import './styles.css';
import { mountApp } from './app';
import { keepScreenAwake, trackVisualViewport } from './ui/device';

const root = document.getElementById('app');
if (!root) throw new Error('Nunchi: #app element is missing from index.html');

trackVisualViewport();
keepScreenAwake();
// Dev only: /?demo replays a scripted dinner (see src/listen/demo.ts); stripped from production builds.
const demo = import.meta.env.DEV && new URLSearchParams(location.search).has('demo');
mountApp(root, localStorage, demo ? (await import('./listen/demo')).demoHooks() : {});
