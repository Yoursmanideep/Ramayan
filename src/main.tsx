import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {CloudControlBar} from './components/CloudControlBar.tsx';
import './index.css';
import {installCloudPagesBridge} from './services/cloudPagesBridge.ts';

installCloudPagesBridge();

createRoot(document.getElementById('root')!).render(
  <>
    <CloudControlBar />
    <App />
  </>
);
