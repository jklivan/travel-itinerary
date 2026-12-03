// Files dropped on (or attached to) something that can't import them itself, such as the AI chat: handed to the trip's
// importer. On the planner page it opens straight away (IMPORT_FILES_EVENT); after moving to another page, the importer
// there picks them up (holdFiles, then heldFiles and clearHeldFiles when it opens).
export const IMPORT_FILES_EVENT = 'postcard:import-files'
export type ImportFilesDetail = { files: File[]; handled: boolean }
const ACCEPTED = /\.(pdf|docx|xlsx|xls|csv|txt|html?|jpe?g|png|gif|webp|heic)$/i

let held: File[] | null = null
export const holdFiles = (files: File[]) => { held = files.slice(0, 20) }
export const heldFiles = () => held
export const clearHeldFiles = () => { held = null }

// The importable files in a drop or a file picker (documents, PDFs and screenshots), up to 20.
export const importable = (list: FileList | File[] | null | undefined) => [...(list ?? [])].filter(file => ACCEPTED.test(file.name) || file.type.startsWith('image/')).slice(0, 20)
export const carriesFiles = (event: { dataTransfer: DataTransfer | null }) => !!event.dataTransfer?.types.includes('Files')

// Offers files to the planner page's importer, if one is listening; false when none is (the caller then moves to one).
export function offerFiles(files: File[]) {
  const detail: ImportFilesDetail = { files, handled: false }
  window.dispatchEvent(new CustomEvent(IMPORT_FILES_EVENT, { detail }))
  return detail.handled
}
