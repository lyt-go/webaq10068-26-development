.PHONY: install frontend build test

install:
	cd frontend && npm ci

frontend:
	cd frontend && npm run dev

build:
	cd frontend && npm run build

# 端到端核验：Chromium 禁缓存打开 gzip 生产预览（先 build），跑核验流程与首开 JS 预算。
test: build
	node tests/e2e-verify.mjs
	node tests/budget-check.mjs
