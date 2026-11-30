<script setup lang="ts">
/** How to download your ORCA activity file (the landing page and the sample bar's "How do I get my file?"). */
const STEPS: Array<[string, string]> = [
  ['Sign in at', 'myorca.com'],
  ['Open', 'My Cards'],
  ['Pick your card and open', 'Card Activity'],
  ['Scroll to the bottom and choose', 'Download CSV'],
]
</script>

<template>
  <ol class="space-y-4">
    <li v-for="([lead, target], i) in STEPS" :key="i" class="flex items-center gap-3">
      <span class="narrow flex size-9 shrink-0 items-center justify-center rounded-full bg-fg text-base font-black text-bg">{{ i + 1 }}</span>
      <span class="text-[15px]">
        {{ lead }}
        <a v-if="i === 0" href="https://www.myorca.com/" target="_blank" rel="noreferrer" class="font-bold underline decoration-2 underline-offset-4 hover:decoration-hi">{{ target }}</a>
        <b v-else>{{ target }}</b>
      </span>
    </li>
  </ol>
</template>
