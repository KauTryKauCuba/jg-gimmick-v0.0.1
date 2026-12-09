import { createApp } from 'vue'
import { createRouter, createWebHistory } from 'vue-router'
import App from './App.vue'
import './style.css'
// Scanner and live-mirror fonts, bundled with the app so every device (Sunmi,
// TV PC) shows the same design, with no internet needed. Only these weights are used.
import '@fontsource/inter/400.css'
import '@fontsource/inter/600.css'
import '@fontsource/roboto-mono/500.css'
import '@fontsource/roboto-mono/600.css'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', component: () => import('./views/HomeView.vue') },
    { path: '/scanner', component: () => import('./views/ScannerView.vue') },
    { path: '/display', component: () => import('./views/DisplayView.vue') },
    { path: '/admin', component: () => import('./views/AdminView.vue') },
  ],
})

createApp(App).use(router).mount('#app')
