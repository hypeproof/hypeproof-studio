# Run from the checkout root inside one build slot. Keep targets checkout-local.
TOOLS := studio-artifact-budget studio-quiet studio-build-health studio-source-watch
.DEFAULT_GOAL := check
.NOTPARALLEL:
.PHONY: check install verify
export CARGO_BUILD_JOBS ?= 2

check:
	@set -eu; for tool in $(TOOLS); do \
		cargo test --release --locked --manifest-path "scripts/$$tool/Cargo.toml" --target-dir "scripts/$$tool/target"; \
	done

install: check
	@set -eu; for tool in $(TOOLS); do \
		crate="scripts/$$tool"; binary="$$crate/target/release/$$tool"; \
		cargo build --release --locked --manifest-path "$$crate/Cargo.toml" --target-dir "$$crate/target"; \
		test -x "$$binary" && test ! -L "$$binary" || exit 1; \
		for input in "$$crate/Cargo.toml" "$$crate/Cargo.lock" "$$crate/src/main.rs"; do \
			test "$$binary" -nt "$$input" || { echo "Stale build for $$tool. Check source timestamps." >&2; exit 1; }; \
		done; \
		echo "Ready: $$binary"; \
	done

verify: check
	@set -eu; for tool in $(TOOLS); do \
		cargo fmt --manifest-path "scripts/$$tool/Cargo.toml" -- --check; \
		cargo clippy --release --locked --manifest-path "scripts/$$tool/Cargo.toml" --target-dir "scripts/$$tool/target" --all-targets -- -D warnings; \
	done
