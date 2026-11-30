import { useSession } from '../stores/session'

/** Opens the system file picker for ORCA activity files and adds what's chosen (replacing the sample). */
export function useFilePicker() {
  const session = useSession()
  return function pickFiles() {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.csv,text/csv'
    input.multiple = true
    input.addEventListener('change', () => {
      if (input.files?.length) void session.addFiles(input.files)
    })
    input.click()
  }
}
