import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { App } from './app/App'
import { DemoProvider } from './state/store'
import { AuthProvider } from './state/auth'
import { DeviceProvider } from './features/device/DeviceContext'
import { installDeviceRetry } from './features/device/device-session'
import './styles/index.css'
import { applyDensity } from './shared/frame/density'

// A session asked to re-prove its device does so silently and retries the request.
installDeviceRetry()
applyDensity()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <DeviceProvider><AuthProvider><DemoProvider><App /></DemoProvider></AuthProvider></DeviceProvider>
    </BrowserRouter>
  </React.StrictMode>,
);