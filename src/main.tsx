import { createRoot } from 'react-dom/client';
import { store } from './core/store';
import { App } from './ui/App';
import './ui/style.css';

const root = createRoot(document.getElementById('root')!);
store.load().then(() => root.render(<App />), (e) => root.render(<p style={{ padding: 32 }}>Certi-Fried could not open its local database: {String(e?.message ?? e)}</p>));
