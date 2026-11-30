<script setup lang="ts">
import { IconArrowRight } from '@tabler/icons-vue'
import { computed } from 'vue'
import { useFilePicker } from '../composables/useFilePicker'
import { formatCurrency, formatCurrencyRound, formatMonthKey, plural } from '../lib/format'
import type { PassSavings } from '../lib/stats'
import { useSession } from '../stores/session'

const props = defineProps<{ savings: PassSavings }>()
const session = useSession()
const pickFiles = useFilePicker()

const headline = computed(() => {
  const { monthsAhead, months, totalSaved } = props.savings
  if (!months.length) return null
  if (monthsAhead === 0) return 'Paying per ride is cheaper for you right now.'
  if (monthsAhead === months.length) return `A monthly pass would have saved you ${formatCurrencyRound(totalSaved)}.`
  return `A monthly pass would have paid off in ${monthsAhead} of ${plural(months.length, 'month')}.`
})
const maxValue = computed(() => Math.max(props.savings.passPrice, ...props.savings.months.map((m) => m.fares)) * 1.08)
</script>

<!-- An information sign in signal yellow: the answer first, then the months that back it up. -->
<template>
  <section v-if="headline" class="bg-hi text-hi-fg">
    <div class="grid gap-x-6 gap-y-4 p-5 sm:grid-cols-[auto_1fr_minmax(0,22rem)] sm:p-6">
      <span class="flex size-9 items-center justify-center rounded-full border-[3px] border-current text-lg font-black" aria-hidden="true">i</span>
      <div>
        <h2 class="wide text-xl leading-tight font-extrabold">{{ headline }}</h2>
        <p class="mt-1.5 text-sm">
          A {{ formatCurrency(savings.passValue) }} PugetPass costs about <b>{{ formatCurrencyRound(savings.passPrice) }} a month</b> and pays off at
          <b>{{ savings.breakEvenRides }} rides</b>. It's an estimate from the fare you pay most; check current prices and reduced-fare options at
          <a href="https://www.myorca.com/" target="_blank" rel="noreferrer" class="font-bold underline underline-offset-2">myorca.com</a>.
        </p>
        <!-- Viewing the sample: the answer that matters is for your own fares. -->
        <button v-if="session.isSample" type="button" data-demo-hide class="mt-3 inline-flex cursor-pointer items-center gap-1.5 text-sm font-bold underline decoration-2 underline-offset-4" @click="pickFiles">
          Check this against your own fares <IconArrowRight class="size-4" />
        </button>
      </div>
      <div class="space-y-2 self-center">
        <div v-for="month in savings.months" :key="month.month" class="grid grid-cols-[2.75rem_1fr_3.25rem] items-center gap-2 text-sm">
          <span class="font-bold">{{ formatMonthKey(month.month).slice(0, 3) }}</span>
          <div class="relative h-3 bg-black/10">
            <div class="absolute inset-y-0 left-0 bg-hi-fg" :style="{ width: `${(month.fares / maxValue) * 100}%` }" />
            <div class="absolute -inset-y-1.5 w-[3px] bg-hi-fg" :style="{ left: `${(savings.passPrice / maxValue) * 100}%` }" />
          </div>
          <span class="num text-right font-bold">{{ formatCurrencyRound(month.fares) }}</span>
        </div>
        <p class="text-xs">Bars: what your rides cost (pass rides count at the pass fare). Line: pass price.</p>
      </div>
    </div>
  </section>
</template>
