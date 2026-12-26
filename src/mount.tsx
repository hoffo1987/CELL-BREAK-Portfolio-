import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/cursors.css';
import './styles/motion.css';
import './styles/cutting-edge.css';
import './styles/world-fonts.css';
import './styles/worlds.css';
import './styles/lightbox.css';
import './styles/print.css';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { detectCapabilities } from './capabilities/detectCapabilities';
import { PrintSheet } from './components/PrintSheet';

if (detectCapabilities().paintWorklet) {
  CSS.paintWorklet
    ?.addModule(`${import.meta.env.BASE_URL}worklets/manga-frame.paint.js`)
    .catch((error: unknown) => console.warn('[cell-break] cornici Houdini non disponibili', error));
}

const root = createRoot(document.getElementById('root')!);
if (new URLSearchParams(location.search).get('view') === 'deck') {
  // Regia: nessun motore 3D e nessun audio, solo i comandi del palco aperto nell'altra finestra.
  void import('./components/RegiaView').then(({ RegiaView }) => root.render(<RegiaView />));
} else {
  // Niente StrictMode: il doppio montaggio creerebbe due renderer sullo stesso canvas.
  root.render(
    <>
      <App />
      <PrintSheet />
    </>,
  );
}
