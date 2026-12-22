import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/cutting-edge.css';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { detectCapabilities } from './capabilities/detectCapabilities';

if (detectCapabilities().paintWorklet) {
  CSS.paintWorklet
    ?.addModule(`${import.meta.env.BASE_URL}worklets/manga-frame.paint.js`)
    .catch((error: unknown) => console.warn('[cell-break] cornici Houdini non disponibili', error));
}

// Niente StrictMode: il doppio montaggio creerebbe due renderer sullo stesso canvas.
createRoot(document.getElementById('root')!).render(<App />);
