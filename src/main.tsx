import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// 全局基础样式必须先于 App（及组件级 CSS Modules）注入：
// 否则后注入的 .btn 等单类选择器会因同特异性覆盖组件里的局部样式。
import './styles/global.css';
import App from './App';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('找不到 #root 挂载点');
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
