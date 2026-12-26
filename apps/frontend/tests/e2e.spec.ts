import { test, expect } from '@playwright/test'

const VIEWPORTS = [360, 390, 768, 1024, 1280, 1440, 1920]
const ROUTES = ['/', '/login', '/register', '/dashboard', '/workflows']

test.describe('Vantaq E2E & Responsive Verification', () => {
  test('Responsive layout check across 360-1920px with zero console/page/5xx errors', async ({ page }) => {
    test.setTimeout(90000)
    const consoleErrors: string[] = []
    const pageErrors: string[] = []
    const serverErrors: string[] = []

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`${page.url()}: ${msg.text()}`)
    })
    page.on('pageerror', (err) => {
      pageErrors.push(`${page.url()}: ${err.message}`)
    })
    page.on('response', (res) => {
      if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.url()}`)
    })

    for (const width of VIEWPORTS) {
      await page.setViewportSize({ width, height: 900 })
      for (const route of ROUTES) {
        await page.goto(route, { waitUntil: 'domcontentloaded' })
        await page.waitForTimeout(250)
        const hasOverflow = await page.evaluate(() => {
          return document.documentElement.scrollWidth > window.innerWidth
        })
        expect(hasOverflow, `Horizontal overflow detected at ${width}px on ${route}`).toBe(false)
      }
    }

    expect(pageErrors, `Page errors: ${pageErrors.join('\n')}`).toEqual([])
    expect(serverErrors, `5xx responses: ${serverErrors.join('\n')}`).toEqual([])
    expect(consoleErrors, `Console errors: ${consoleErrors.join('\n')}`).toEqual([])
  })

  test('Full authenticated journey: register, login, dashboard, project, job submit, workflows, logout', async ({ page }) => {
    const email = `pw-redesign-${Date.now()}@vantaq.local`
    const pass = 'VantaqPW!2026'
    const consoleErrors: string[] = []
    const serverErrors: string[] = []

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`${page.url()}: ${msg.text()}`)
    })
    page.on('response', (res) => {
      if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.url()}`)
    })

    // 1. Register
    await page.goto('/register', { waitUntil: 'networkidle' })
    await page.locator('#name').fill('Playwright Redesign User')
    await page.locator('#email').fill(email)
    await page.locator('#password').fill(pass)
    await page.locator('button[type="submit"]').click()
    await page.waitForURL('**/login', { timeout: 10000 })

    // 2. Login
    await expect(page.getByRole('heading', { name: 'Sign in to your workspace' })).toBeVisible()
    const loginForm = page.locator('form').filter({ has: page.getByRole('button', { name: 'Sign in' }) })
    await loginForm.locator('#email').fill(email)
    await loginForm.locator('#password').fill(pass)
    await loginForm.getByRole('button', { name: 'Sign in' }).click()
    await page.waitForURL('**/dashboard', { timeout: 10000 })

    await expect(page.getByRole('heading', { name: 'Operations Dashboard' })).toBeVisible()

    // 3. Create project from Dashboard
    await page.getByRole('button', { name: /New Project/i }).click()
    await page.getByLabel('Project name').fill(`pw-proj-${Date.now()}`)
    await page.getByRole('button', { name: 'Create Project' }).click()
    await page.waitForTimeout(800)

    // 4. Submit a job in Job Explorer
    await page.getByRole('button', { name: /Submit Job/i }).click()
    await page.getByRole('button', { name: /Enqueue Job/i }).click()
    await expect(page.getByText('Job submitted to queue.')).toBeVisible({ timeout: 10000 })

    // 5. Navigate to Workflows
    await page.getByRole('link', { name: 'Workflows' }).first().click()
    await page.waitForURL('**/workflows', { timeout: 10000 })
    await expect(page.getByRole('heading', { name: 'Workflows' })).toBeVisible()

    // 6. Log out and verify redirect to /login
    await page.getByRole('button', { name: /Log out/i }).click()
    await page.waitForURL('**/login', { timeout: 10000 })

    expect(serverErrors).toEqual([])
    expect(consoleErrors).toEqual([])
  })
})
