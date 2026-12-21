import './styles.css';
import { mountApp } from './app';
import { forgetRoomLink, isRoomHash, takeRoomLink } from './room/link';
import { keepScreenAwake, trackVisualViewport } from './ui/device';
import { mountGuestNotice, mountGuestPage } from './ui/guest-page';

const root = document.getElementById('app');
if (!root) throw new Error('Nunchi: #app element is missing from index.html');

trackVisualViewport();
keepScreenAwake();
// A room link opened in a tab that already shows Nunchi changes only the part after the `#`.
window.addEventListener('hashchange', () => {
  if (isRoomHash(location.hash)) location.reload();
});
const guest = takeRoomLink();
if (guest && 'link' in guest) mountGuestPage(root, guest.link, { onEnded: (lang) => forgetRoomLink(lang) });
else if (guest) mountGuestNotice(root, guest.closed, guest.lang);
else {
  // Dev only: /?demo replays a scripted dinner (see src/listen/demo.ts); stripped from production builds.
  const demo = import.meta.env.DEV && new URLSearchParams(location.search).has('demo');
  mountApp(root, localStorage, demo ? (await import('./listen/demo')).demoHooks() : {});
}
