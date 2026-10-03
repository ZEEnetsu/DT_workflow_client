import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { App } from './app/App'
import { DemoProvider } from './state/store'
import { AuthProvider } from './state/auth'
import './styles/index.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider><DemoProvider><App /></DemoProvider></AuthProvider>
    </BrowserRouter>
  </React.StrictMode>,
)
