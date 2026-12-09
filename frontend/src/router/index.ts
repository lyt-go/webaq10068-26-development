import { createRouter, createWebHistory } from 'vue-router'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'overview', component: () => import('@/views/Overview.vue') },
    { path: '/:moduleKey', name: 'module', component: () => import('@/views/WorkbenchView.vue'), props: true },
  ],
})

export default router
