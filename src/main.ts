import { createPinia } from 'pinia'
import { createApp } from 'vue'
import App from './App.vue'
// Starts following the device's light/dark setting on every page, including the landing page.
import './composables/useTheme'
import './style.css'

createApp(App).use(createPinia()).mount('#app')
