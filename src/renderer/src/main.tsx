import React from 'react'
import { createRoot } from 'react-dom/client'
import 'highlight.js/styles/github-adaptive.css'
import './styles.css'
import App from './App'
import { useApp } from './store'

const initialTheme = useApp.getState().theme
document.documentElement.dataset.theme = initialTheme
void window.agentApi.setTheme(initialTheme).catch(() => {})

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
