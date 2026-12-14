import { create } from 'zustand'

interface ExportUiState {
  open: boolean
  setOpen: (open: boolean) => void
}

export const useExportUiStore = create<ExportUiState>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}))
