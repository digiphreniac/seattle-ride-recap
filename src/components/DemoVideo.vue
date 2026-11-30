<script setup lang="ts">
import { IconArrowRight, IconChevronLeft, IconChevronRight, IconPlayerPauseFilled, IconPlayerPlayFilled } from '@tabler/icons-vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useReducedMotion } from '../composables/useReducedMotion'
import { useSession } from '../stores/session'
import clips from './demo-clips.json'

/**
 * The landing page's demo: short muted clips of the app playing the sample data (scripts/video/), one
 * per feature, played in order and looping. Captions are page text under the video, with previous /
 * next buttons and a chapter bar to jump between clips. "Try it with sample data" opens the sample;
 * clicking the picture pauses or plays it.
 *  - Clips load only once the player is on screen and the page is idle, so it never slows a visitor
 *    who came to drop a file; until then (and for reduced motion or Save-Data) each clip's poster shows.
 *  - Two video elements take turns: the next clip loads behind the one playing and is swapped in only
 *    once its first frame is ready, so nothing (no poster, no blank frame) flashes between clips.
 *  - A Pause/Play button (it plays for more than 5 seconds, WCAG 2.2.2).
 */
type Clip = { id: string; caption: string; aside?: string }
const CLIPS = clips as Clip[]

const session = useSession()
const reducedMotion = useReducedMotion()
const base = import.meta.env.BASE_URL

const videos = ref<HTMLVideoElement[]>([])
const root = ref<HTMLElement | null>(null)
/** The clip on screen. */
const index = ref(0)
/** Which of the two video elements is on screen. */
const front = ref(0)
/** Each element's file; the back one holds the next clip (or one being jumped to). */
const files = ref<Array<string | undefined>>([undefined, undefined])
/** A clip asked for (next, previous or a chapter) whose file is still loading in the back element. */
let pending: number | null = null
/** The current clip's progress, 0–1, for the chapter bar. */
const progress = ref(0)
/** Video files are requested only once the player should start loading. */
const active = ref(false)
const playing = ref(false)
/** The visitor paused it (or reduced motion / Save-Data is on): don't start it on our own. */
const held = ref(false)
const ext = ref<'webm' | 'mp4'>('mp4')

const clip = computed(() => CLIPS[index.value])
const at = (i: number) => (i + CLIPS.length) % CLIPS.length
const fileFor = (i: number) => `${base}demo/clips/${CLIPS[at(i)].id}.${ext.value}`
/** Posters only while the player isn't running; mid-play they'd flash before each clip's first frame. */
const poster = computed(() => (!active.value || held.value ? `${base}demo/clips/${clip.value.id}.webp` : undefined))
const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true
const frontVideo = () => videos.value[front.value]
const back = () => 1 - front.value

let observer: IntersectionObserver | null = null
let visible = false
const onVisibility = () => (document.hidden ? pause(false) : maybePlay())

/** Load the current clip in front and the next one behind it. */
function arm() {
  const f = [...files.value]
  f[front.value] = fileFor(index.value)
  f[back()] = fileFor(index.value + 1)
  files.value = f
}
function maybePlay() {
  if (!active.value || held.value || !visible || document.hidden) return
  frontVideo()?.play().then(
    () => (playing.value = true),
    () => (playing.value = false),
  )
}
function pause(byUser: boolean) {
  frontVideo()?.pause()
  playing.value = false
  if (byUser) held.value = true
}
function toggle() {
  if (playing.value) return pause(true)
  held.value = false
  if (!active.value) {
    active.value = true
    arm()
  }
  visible = true
  requestAnimationFrame(maybePlay)
}

/** Show clip `i` (wrapping). Playing: it swaps in once loaded. Paused or not started: its poster. */
function go(i: number) {
  const target = at(i)
  if (!active.value || held.value) {
    frontVideo()?.pause()
    index.value = target
    progress.value = 0
    if (active.value) arm()
    return
  }
  pending = target
  const b = back()
  const want = fileFor(target)
  if (files.value[b] !== want) {
    const f = [...files.value]
    f[b] = want
    files.value = f // its loadeddata calls swap()
  } else if ((videos.value[b]?.readyState ?? 0) >= 2) swap()
}
function swap() {
  if (pending == null) return
  const b = back()
  const next = videos.value[b]
  frontVideo()?.pause()
  if (next.currentTime) next.currentTime = 0 // (a seek would briefly drop its frame; skip it at 0)
  front.value = b
  index.value = pending
  pending = null
  progress.value = 0
  next.play().then(
    () => (playing.value = true),
    () => (playing.value = false),
  )
  // Queue the clip after this one in the element that just went behind.
  const f = [...files.value]
  f[back()] = fileFor(index.value + 1)
  files.value = f
}
function onLoaded(slot: number) {
  if (slot === front.value) maybePlay()
  else if (pending != null && files.value[slot] === fileFor(pending)) swap()
}

/** Progress follows the video every frame while it plays (timeupdate only fires about 4× a second). */
let raf = 0
function followProgress() {
  const v = frontVideo()
  if (v?.duration) progress.value = v.currentTime / v.duration
  raf = requestAnimationFrame(followProgress)
}
watch(playing, (isPlaying) => {
  cancelAnimationFrame(raf)
  if (isPlaying) followProgress()
})

onMounted(() => {
  ext.value = document.createElement('video').canPlayType('video/webm; codecs="vp9"') ? 'webm' : 'mp4'
  document.addEventListener('visibilitychange', onVisibility)
  held.value = reducedMotion.value || saveData
  const start = () => {
    observer = new IntersectionObserver(
      ([entry]) => {
        visible = entry.isIntersecting
        if (visible && !held.value && !active.value) {
          active.value = true
          arm()
        }
        if (visible) requestAnimationFrame(maybePlay)
        else pause(false)
      },
      { threshold: 0.25 },
    )
    if (root.value) observer.observe(root.value)
  }
  const idle = () => ('requestIdleCallback' in window ? requestIdleCallback(start, { timeout: 2000 }) : setTimeout(start, 300))
  if (document.readyState === 'complete') idle()
  else addEventListener('load', idle, { once: true })
})
onBeforeUnmount(() => {
  cancelAnimationFrame(raf)
  observer?.disconnect()
  document.removeEventListener('visibilitychange', onVisibility)
})
watch(reducedMotion, (reduce) => reduce && pause(true))
</script>

<template>
  <!-- data-demo-hide: the demo recorder hides this player when it films the landing page. -->
  <div ref="root" data-demo-hide>
    <div class="relative">
      <!-- Clicking the picture pauses or plays it (the corner button is the accessible control). -->
      <div class="relative aspect-[4/3] overflow-hidden border-2 border-band-muted/40 bg-black" aria-hidden="true" @click="toggle">
        <video
          v-for="slot in [0, 1]"
          :key="slot"
          :ref="(el) => (videos[slot] = el as HTMLVideoElement)"
          class="absolute inset-0 h-full w-full"
          :class="slot === front ? 'opacity-100' : 'opacity-0'"
          :src="files[slot]"
          :poster="slot === front ? poster : undefined"
          width="1200"
          height="900"
          muted
          playsinline
          :preload="slot === front ? 'none' : 'auto'"
          disablepictureinpicture
          @loadeddata="onLoaded(slot)"
          @ended="slot === front && go(index + 1)"
          @pause="slot === front && (playing = false)"
          @play="slot === front && (playing = true)"
        />
      </div>
      <button
        type="button"
        class="btn-hi absolute top-3 left-3 cursor-pointer px-3 py-1.5 text-sm shadow-[3px_3px_0_#111] focus-visible:outline-4 focus-visible:outline-white"
        :disabled="session.loading"
        aria-describedby="demo-description"
        @click="session.loadSample()"
      >
        Try it with sample data <IconArrowRight class="size-4" />
      </button>
      <button
        type="button"
        class="absolute right-3 bottom-3 flex size-10 cursor-pointer items-center justify-center bg-black/80 text-white hover:bg-black focus-visible:outline-4 focus-visible:outline-hi"
        :aria-label="playing ? 'Pause demo' : 'Play demo'"
        :title="playing ? 'Pause demo' : 'Play demo'"
        @click="toggle"
      >
        <IconPlayerPauseFilled v-if="playing" class="size-5" />
        <IconPlayerPlayFilled v-else class="size-5" />
      </button>
    </div>

    <!-- Chapters: one segment per clip; the current one fills as it plays. -->
    <div class="mt-3 flex gap-1.5" role="group" aria-label="Demo clips">
      <button
        v-for="(item, i) in CLIPS"
        :key="item.id"
        type="button"
        class="group flex h-4 flex-1 cursor-pointer items-center"
        :aria-label="`Clip ${i + 1} of ${CLIPS.length}: ${item.caption}`"
        :aria-current="i === index ? 'step' : undefined"
        :title="item.caption"
        @click="go(i)"
      >
        <span class="block h-1 w-full overflow-hidden bg-band-muted/35 group-hover:bg-band-muted/60">
          <span class="block h-full bg-hi transition-[width] duration-200 ease-out" :style="{ width: `${i < index ? 100 : i === index ? progress * 100 : 0}%` }" />
        </span>
      </button>
    </div>

    <div class="mt-1 flex items-center gap-2">
      <button type="button" class="flex size-10 shrink-0 cursor-pointer items-center justify-center text-band-fg hover:bg-band focus-visible:outline-4 focus-visible:outline-hi" :aria-label="`Previous clip: ${CLIPS[at(index - 1)].caption}`" :title="CLIPS[at(index - 1)].caption" @click="go(index - 1)">
        <IconChevronLeft class="size-6" />
      </button>
      <p class="min-w-0 flex-1 text-center leading-tight">
        <span class="text-lg font-extrabold text-band-fg">{{ clip.caption }}</span>
        <span v-if="clip.aside" class="block text-sm text-band-muted">{{ clip.aside }}</span>
      </p>
      <button type="button" class="flex size-10 shrink-0 cursor-pointer items-center justify-center text-band-fg hover:bg-band focus-visible:outline-4 focus-visible:outline-hi" :aria-label="`Next clip: ${CLIPS[at(index + 1)].caption}`" :title="CLIPS[at(index + 1)].caption" @click="go(index + 1)">
        <IconChevronRight class="size-6" />
      </button>
    </div>
    <p id="demo-description" class="sr-only">
      Demo: a sample rider's ORCA file opens to their top line, pass savings and busiest hours, then three years of rides replay on a map of Seattle. Opens the sample data.
    </p>
  </div>
</template>
