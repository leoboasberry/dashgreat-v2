import { useState } from 'react'
import { Layers } from 'lucide-react'
import ViewManager from './ViewManager'

export default function ViewSelector() {
  const [open, setOpen] = useState(false)

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-[#0D2F9F] hover:bg-blue-50 px-3 py-1.5 rounded-lg transition-colors"
        title="Gerenciar visões"
      >
        <Layers size={14} />
        <span className="hidden sm:inline">Visões</span>
      </button>
      {open && <ViewManager onClose={() => setOpen(false)} />}
    </>
  )
}
