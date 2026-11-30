<script setup lang="ts">
import { IconArrowRight, IconCheck, IconX } from '@tabler/icons-vue'
import { PopoverArrow, PopoverClose, PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import { onBeforeUnmount, watch } from 'vue'
import { useFilePicker } from '../composables/useFilePicker'
import { useSession } from '../stores/session'
import GetFileSteps from './GetFileSteps.vue'

/**
 * Under the header while the sample rider is showing: it says so, and offers the visitor's own file
 * (the picker opens right here; their file replaces the sample). After the switch it confirms briefly.
 * `data-demo-hide`: the demo video recorder hides it.
 */
const session = useSession()
const pickFiles = useFilePicker()

let timer = 0
watch(
  () => session.switchedFromSample,
  (switched) => {
    clearTimeout(timer)
    if (switched) timer = window.setTimeout(() => (session.switchedFromSample = false), 6000)
  },
)
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <div v-if="session.isSample" class="bg-hi text-hi-fg" data-demo-hide>
    <div class="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 text-sm sm:px-6">
      <p class="font-bold">You're viewing a sample rider.</p>
      <button type="button" class="btn cursor-pointer bg-hi-fg px-3 py-1.5 text-sm text-hi hover:brightness-110" :disabled="session.loading" @click="pickFiles">
        {{ session.loading ? 'Reading your file…' : 'See your own rides' }} <IconArrowRight class="size-4" />
      </button>
      <PopoverRoot>
        <PopoverTrigger class="cursor-pointer font-semibold underline decoration-2 underline-offset-4">How do I get my file?</PopoverTrigger>
        <PopoverPortal>
          <PopoverContent align="start" :side-offset="10" class="panel z-40 w-[min(24rem,calc(100vw-2rem))] p-5">
            <div class="mb-4 flex items-start justify-between gap-3">
              <p class="label">Get your ORCA file</p>
              <PopoverClose class="btn -mt-1 -mr-2 size-8 p-0" aria-label="Close"><IconX class="size-4" /></PopoverClose>
            </div>
            <GetFileSteps />
            <p class="mt-4 text-sm text-muted">Then choose <b class="text-fg">See your own rides</b>, or drop the file anywhere on this page. It stays on your device.</p>
            <PopoverArrow class="fill-bg" />
          </PopoverContent>
        </PopoverPortal>
      </PopoverRoot>
    </div>
  </div>
  <div v-else-if="session.switchedFromSample" class="bg-band-2 text-band-fg" role="status">
    <div class="mx-auto flex max-w-6xl items-center gap-2 px-4 py-2.5 text-sm font-bold sm:px-6">
      <IconCheck class="size-4 text-hi" /> Showing your rides now. The sample rider is gone.
    </div>
  </div>
</template>
