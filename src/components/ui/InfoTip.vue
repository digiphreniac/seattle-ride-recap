<script setup lang="ts">
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'

defineProps<{ text: string }>()
</script>

<!-- A popover rather than a tooltip, so it also opens with a tap on phones. -->
<template>
  <PopoverRoot>
    <PopoverTrigger
      class="inline-flex size-4 items-center justify-center rounded-full border-[1.5px] border-current text-[10px] font-black text-faint normal-case hover:text-fg"
      aria-label="What does this mean?"
    >i</PopoverTrigger>
    <PopoverPortal>
      <PopoverContent side="top" :side-offset="6" class="z-50 max-w-64 bg-band px-3 py-2 text-xs leading-relaxed text-band-fg">
        {{ text }}
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>
