import React from 'react'
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom'
import { MonitorProvider } from './context/MonitorContext'
import Navbar from './components/Navbar'
import ConnectionStatus from './components/ConnectionStatus'
import Dashboard from './pages/Dashboard'
import BotDetail from './pages/BotDetail'
import Settings from './pages/Settings'

function App() {
  return (
    <MonitorProvider>
      <Router>
        <div className="min-h-screen flex flex-col bg-[var(--bg-primary)]">
          <Navbar />
          <ConnectionStatus />
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/bot/:botKey" element={<BotDetail />} />
            <Route path="/settings" element={<Settings />} />
          </Routes>
        </div>
      </Router>
    </MonitorProvider>
  )
}

export default App
