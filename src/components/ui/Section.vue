<script setup lang="ts">
defineProps<{ title: string; note?: string }>()
</script>

<!-- A titled block: small caps heading followed by a heavy rule, like a sign panel header. -->
<template>
  <section>
    <header class="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
      <h2 class="text-[13px] font-extrabold tracking-[0.12em] uppercase">{{ title }}</h2>
      <span class="h-0.5 min-w-8 flex-1 bg-fg" />
      <span v-if="note" class="text-xs text-muted">{{ note }}</span>
      <slot name="actions" />
    </header>
    <slot />
  </section>
</template>
