import './styles.css';
import { mountApp } from './app';
import { keepScreenAwake, trackVisualViewport } from './ui/device';

const root = document.getElementById('app');
if (!root) throw new Error('Nunchi: #app element is missing from index.html');

trackVisualViewport();
keepScreenAwake();
mountApp(root);
