import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HomePage } from '@/pages/home';
import './styles/index.css';

const root = document.getElementById('root');
if (root === null) throw new Error('Нет элемента #root');

createRoot(root).render(
  <StrictMode>
    <HomePage />
  </StrictMode>,
);
