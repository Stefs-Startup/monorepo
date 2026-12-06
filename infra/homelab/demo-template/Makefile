# Demo one command at a time.
#
#   make up NAME=foo IMAGE=ghcr.io/me/foo PORT=3001
#   make ls
#   make down NAME=foo
#
# NAME must match ^[a-z0-9-]+$ — it becomes the URL path and the compose project.

NAME ?=
IMAGE ?=
PORT ?= 3001
TTL_DAYS ?= 7
CPUS ?= 1
MEMORY ?= 1g

.PHONY: up down ls public private gc

up:
	@test -n "$(NAME)" || (echo "NAME is required" >&2; exit 1)
	@test -n "$(IMAGE)" || (echo "IMAGE is required" >&2; exit 1)
	@CREATED=$$(date +%s) TTL_DAYS=$(TTL_DAYS) CPUS=$(CPUS) MEMORY=$(MEMORY) \
		NAME=$(NAME) IMAGE=$(IMAGE) PORT=$(PORT) \
		docker compose -p demo-$(NAME) up -d --pull missing
	@bin/demo expose $(NAME) $(PORT)

down:
	@bin/demo down $(NAME)

ls:
	@bin/demo ls

public:
	@bin/demo public $(NAME) on

private:
	@bin/demo public $(NAME) off

gc:
	@bin/demo gc
