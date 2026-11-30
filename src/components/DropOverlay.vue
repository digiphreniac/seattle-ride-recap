<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useSession } from '../stores/session'

/** Lets people drop more files anywhere once a file is already loaded. */
const session = useSession()
const visible = ref(false)
let depth = 0

const isFileDrag = (event: DragEvent) => event.dataTransfer?.types.includes('Files') ?? false
const onEnter = (event: DragEvent) => {
  if (!isFileDrag(event)) return
  event.preventDefault()
  depth += 1
  visible.value = true
}
const onOver = (event: DragEvent) => isFileDrag(event) && event.preventDefault()
const onLeave = (event: DragEvent) => {
  if (!isFileDrag(event)) return
  depth = Math.max(0, depth - 1)
  if (!depth) visible.value = false
}
const onDrop = async (event: DragEvent) => {
  if (!isFileDrag(event)) return
  event.preventDefault()
  depth = 0
  visible.value = false
  if (event.dataTransfer?.files.length) await session.addFiles(event.dataTransfer.files)
}

onMounted(() => {
  window.addEventListener('dragenter', onEnter)
  window.addEventListener('dragover', onOver)
  window.addEventListener('dragleave', onLeave)
  window.addEventListener('drop', onDrop)
})
onBeforeUnmount(() => {
  window.removeEventListener('dragenter', onEnter)
  window.removeEventListener('dragover', onOver)
  window.removeEventListener('dragleave', onLeave)
  window.removeEventListener('drop', onDrop)
})
</script>

<template>
  <Transition enter-from-class="opacity-0" leave-to-class="opacity-0" enter-active-class="transition-opacity" leave-active-class="transition-opacity">
    <div v-if="visible" class="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6">
      <div class="flex items-center gap-4 bg-hi px-8 py-6 text-hi-fg">
        <span class="text-4xl font-black">↓</span>
        <div>
          <p class="wide text-xl font-extrabold">Drop to add this file</p>
          <p class="text-sm">It's combined with the files you already have open.</p>
        </div>
      </div>
    </div>
  </Transition>
</template>
