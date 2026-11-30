import { ref, watch } from 'vue'
import { ROUTES_MODES, type RoutesMode } from '../components/map/mapStyles'
import { readPreference, writePreference } from '../lib/storage'

const routesMode = ref<RoutesMode>(readPreference('routes-mode', 'near', ROUTES_MODES.map((mode) => mode.value)))
const routeNumbers = ref(readPreference('route-numbers', 'off', ['on', 'off']) === 'on')
/** Replay: the current stop's name on a plate beside the target. */
const stopNames = ref(readPreference('replay-stop-names', 'on', ['on', 'off']) === 'on')

watch(routesMode, (value) => writePreference('routes-mode', value))
watch(routeNumbers, (value) => writePreference('route-numbers', value ? 'on' : 'off'))
watch(stopNames, (value) => writePreference('replay-stop-names', value ? 'on' : 'off'))

/** Map display settings, shared by Overview and Replay and remembered in this browser. */
export function useMapPrefs() {
  return { routesMode, routeNumbers, stopNames }
}
