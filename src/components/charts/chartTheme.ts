import {
  ArcElement,
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Filler,
  Legend,
  LinearScale,
  LineElement,
  PointElement,
  Tooltip,
  type ChartOptions,
} from 'chart.js'
import { MatrixController, MatrixElement } from 'chartjs-chart-matrix'
import { computed } from 'vue'
import { onReducedMotionChange } from '../../composables/useReducedMotion'
import { useTheme } from '../../composables/useTheme'

ChartJS.register(ArcElement, BarElement, CategoryScale, Filler, Legend, LinearScale, LineElement, PointElement, Tooltip, MatrixController, MatrixElement)
ChartJS.defaults.font.family = "'Archivo Variable', ui-sans-serif, system-ui, sans-serif"
ChartJS.defaults.font.size = 11
// Change only the duration. Replacing the whole `animation` object drops Chart.js's built-in
// settings (including each property's interpolation type), which crashes its shared animation
// loop the first time a color animates and freezes every chart on the page.
// With the device's Reduce motion setting on, charts update without animating.
onReducedMotionChange((reduced) => {
  if (ChartJS.defaults.animation) ChartJS.defaults.animation.duration = reduced ? 0 : 250
})

/** Chart colors that follow the light/dark theme. */
export function useChartTheme() {
  const { isDark } = useTheme()
  return computed(() => {
    const dark = isDark.value
    // Platform palette: ink-colored marks, signal yellow for the one thing to notice.
    return {
      dark,
      text: dark ? '#a8a8a8' : '#595959',
      grid: dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.07)',
      ink: dark ? '#f2f2f2' : '#0d0d0d',
      inkSoft: dark ? 'rgba(242,242,242,0.12)' : 'rgba(13,13,13,0.08)',
      hi: '#ffcd1c',
      surface: dark ? '#0c0c0c' : '#ffffff',
      tooltipBg: '#111111',
      tooltipFg: '#ffffff',
    }
  })
}

export type ChartTheme = ReturnType<typeof useChartTheme>['value']

/** Shared axis, grid and tooltip styling for bar and line charts. */
export function cartesianOptions<T extends 'bar' | 'line'>(theme: ChartTheme, options: { yTitle?: string; xMaxTicks?: number; stacked?: boolean } = {}): ChartOptions<T> {
  return {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: tooltip(theme),
    },
    scales: {
      x: {
        stacked: options.stacked,
        grid: { display: false },
        border: { display: false },
        ticks: { color: theme.text, maxRotation: 0, autoSkipPadding: 12, maxTicksLimit: options.xMaxTicks },
      },
      y: {
        stacked: options.stacked,
        beginAtZero: true,
        grid: { color: theme.grid },
        border: { display: false },
        ticks: { color: theme.text, precision: 0, maxTicksLimit: 5 },
        title: options.yTitle ? { display: true, text: options.yTitle, color: theme.text } : undefined,
      },
    },
  } as unknown as ChartOptions<T>
}

export function tooltip(theme: ChartTheme) {
  return {
    backgroundColor: theme.tooltipBg,
    titleColor: theme.tooltipFg,
    bodyColor: theme.tooltipFg,
    padding: 10,
    cornerRadius: 0,
    displayColors: false,
    titleFont: { weight: 700 as const },
  }
}

/** Bar colors: ink, with the tallest bar(s) in signal yellow so the peak reads at a glance. */
export function peakColors(values: number[], theme: ChartTheme) {
  const max = Math.max(...values)
  return values.map((value) => (value === max && max > 0 ? theme.hi : theme.ink))
}
