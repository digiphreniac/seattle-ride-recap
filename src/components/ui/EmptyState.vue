<script setup lang="ts">
defineProps<{ title: string; body?: string }>()
</script>

<template>
  <div class="border-2 border-dashed border-line px-4 py-8 text-center">
    <p class="text-sm font-bold">{{ title }}</p>
    <p v-if="body" class="mx-auto mt-1 max-w-sm text-sm text-muted">{{ body }}</p>
  </div>
</template>
