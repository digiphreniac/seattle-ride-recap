<script setup lang="ts">
import { IconArrowRight, IconLock } from '@tabler/icons-vue'
import { defineAsyncComponent, ref } from 'vue'
import { plural } from '../lib/format'
import { useSession } from '../stores/session'
import GetFileSteps from './GetFileSteps.vue'

const session = useSession()
// Lazy, so the video's code stays out of the app's first load.
const DemoVideo = defineAsyncComponent(() => import('./DemoVideo.vue'))
const over = ref(false)


async function onPick(event: Event) {
  const target = event.target as HTMLInputElement
  if (target.files?.length) await session.addFiles(target.files)
  target.value = ''
}

async function onDrop(event: DragEvent) {
  over.value = false
  if (event.dataTransfer?.files.length) await session.addFiles(event.dataTransfer.files)
}
</script>

<template>
  <main class="flex-1">
    <!-- Hero as a departure sign -->
    <section class="bg-band-2 text-band-fg">
      <div class="mx-auto grid max-w-6xl gap-6 px-4 py-10 sm:grid-cols-[auto_1fr] sm:items-center sm:px-6 sm:py-14 lg:grid-cols-[auto_minmax(0,1fr)_minmax(0,520px)] lg:gap-8">
        <span class="hidden size-20 items-center justify-center bg-hi text-5xl font-black text-hi-fg sm:flex lg:self-start" aria-hidden="true">→</span>
        <div class="lg:self-start">
          <h1 class="wide text-[34px] leading-[1.02] font-extrabold tracking-tight text-balance sm:text-[52px]">Where have you been riding?</h1>
          <p class="mt-3 max-w-2xl text-lg text-band-muted">
            Add your ORCA card activity to see your most-used stops and routes, when you ride, and what you spend. Then watch it all play back on a map.
          </p>
        </div>
        <DemoVideo class="sm:col-span-2 lg:col-span-1" />
      </div>
    </section>

    <div class="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      <div class="grid gap-8 lg:grid-cols-[1.4fr_1fr]">
        <div>
          <div v-if="session.savedFiles.length" class="mb-4 flex flex-wrap items-center gap-3 bg-hi p-4 text-hi-fg">
            <p class="min-w-0 flex-1 font-bold">Welcome back. {{ plural(session.savedFiles.length, 'file') }} saved in this browser.</p>
            <button type="button" class="btn bg-hi-fg text-hi" @click="session.restoreSaved()">Continue <IconArrowRight class="size-4" /></button>
          </div>

          <label
            class="flex cursor-pointer flex-col items-center justify-center border-[3px] border-dashed px-6 py-14 text-center transition-colors sm:py-20"
            :class="over ? 'border-fg bg-hi text-hi-fg' : 'border-frame hover:bg-soft'"
            @dragover.prevent="over = true"
            @dragleave="over = false"
            @drop.prevent="onDrop"
          >
            <span class="wide text-2xl font-extrabold">{{ session.loading ? 'Reading your file…' : 'Drop your ORCA file here' }}</span>
            <span class="mt-2 text-[15px]" :class="over ? '' : 'text-muted'">or <span class="font-bold underline underline-offset-4">choose a file</span>. You can add more than one.</span>
            <input type="file" accept=".csv,text/csv" multiple class="sr-only" @change="onPick" />
          </label>

          <p v-if="session.error" role="alert" class="mt-3 border-l-4 border-warn bg-soft px-4 py-3 text-sm">{{ session.error }}</p>

          <div class="mt-4 flex flex-wrap items-center justify-between gap-3">
            <p class="flex items-center gap-2 text-sm font-semibold"><IconLock class="size-4" /> Your file stays on your device. Nothing is uploaded.</p>
            <button type="button" class="btn-quiet" @click="session.loadSample()">Try it with sample data</button>
          </div>
        </div>

        <section>
          <header class="mb-4 flex items-center gap-3">
            <h2 class="text-[13px] font-extrabold tracking-[0.12em] uppercase">Get your ORCA file</h2>
            <span class="h-0.5 flex-1 bg-fg" />
          </header>
          <GetFileSteps />
          <p class="mt-5 text-sm text-muted">The file is named something like <span class="font-semibold text-fg">Card-Activity-1234….csv</span>. Drop it in the box.</p>
        </section>
      </div>
    </div>
  </main>
</template>
