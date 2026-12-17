run:
	npm ci && npm start

test:
	npm ci && npm test

docker:
	docker compose up --build

.PHONY: run test docker
