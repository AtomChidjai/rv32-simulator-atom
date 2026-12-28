"""Tests for write-back split caches, profiler stats, virtual MMIO peripherals, and CLI modes."""

import json
import os
import pytest

from rv32i import Simulator
from rv32i.builder import RISCV_GCC
from rv32i.cache import Cache
from rv32i.cli import main as cli_main
from rv32i.memory import Memory

_HAS_GCC = os.path.isfile(RISCV_GCC)


def test_write_back_cache_tracks_dirty_evictions_writebacks_and_amat() -> None:
    mem = Memory()
    # Direct-mapped 128B cache, 64B blocks -> 2 sets (set 0 covers 0x0000 and 0x0080)
    cache = Cache(mem, total_size=128, block_size=64, ways=1, policy="fifo", write_policy="write_back")

    cache.write_word(0x0000, 0xDEADBEEF)
    # In write-back mode, backing memory is NOT yet updated until eviction or flush_dirty()
    assert mem.read_word(0x0000) == 0
    assert cache.sets[0][0].dirty is True
    assert cache.write_misses == 1
    assert cache.writebacks == 0

    # Write hit to same block
    cache.write_word(0x0004, 0x12345678)
    assert cache.write_hits == 1
    assert mem.read_word(0x0004) == 0

    # Conflict miss to set 0 (address 0x0080) forces eviction + writeback of 0x0000 block!
    _ = cache.read_word(0x0080)
    assert cache.evictions == 1
    assert cache.writebacks == 1
    assert mem.read_word(0x0000) == 0xDEADBEEF
    assert mem.read_word(0x0004) == 0x12345678
    assert cache.read_misses == 1

    stats = cache.get_stats()
    assert stats["write_policy"] == "write_back"
    assert stats["writebacks"] == 1
    assert cache.amat(miss_penalty=10) > 1.0


def test_independent_icache_and_dcache_configuration() -> None:
    sim = Simulator()
    assert sim.configure_icache(total_size=4096, ways=2, block_size=32, policy="lru") is True
    assert sim.configure_dcache(
        total_size=8192, ways=4, block_size=64, policy="fifo", write_policy="write_back"
    ) is True
    assert sim.icache.geom.total_size == 4096
    assert sim.icache.ways == 2
    assert sim.dcache.geom.total_size == 8192
    assert sim.dcache.ways == 4
    assert sim.dcache.write_policy == "write_back"


@pytest.mark.skipif(not _HAS_GCC, reason="riscv64 toolchain required")
def test_led_matrix_example_and_virtual_peripherals_and_profiler() -> None:
    sim = Simulator(max_cycles=3000)
    sim.load("programs/examples/led_matrix.c")
    sim.set_switches(0x5C)
    sim.run(delay=0)

    assert sim.proc.halted
    periph = sim.peripherals_snapshot()
    assert periph["led_bar"] == 0x5C
    assert periph["switches"] == 0x5C
    assert periph["matrix_dim"] == 16
    # Diagonal pixel (0,0) and (7,7) were written non-zero
    assert periph["matrix_rgb565"][0] != 0
    assert periph["matrix_rgb565"][7 * 16 + 7] != 0
    assert periph["matrix_hex"][0].startswith("#")

    prof = sim.profile_stats()
    assert prof["total_retired"] > 0
    assert prof["instruction_mix"]["store"] > 0
    assert prof["hotspots"]
    assert prof["hotspots"][0]["symbol"] in ("_start", "pack_rgb565")


@pytest.mark.skipif(not _HAS_GCC, reason="riscv64 toolchain required")
def test_cli_pipeline_mode_stats_and_json_export(tmp_path) -> None:
    out_json = tmp_path / "trace.json"
    rc = cli_main(
        [
            "programs/examples/led_matrix.s",
            "--mode",
            "pipe",
            "--branch-predict",
            "2bit",
            "--max-cycles",
            "500",
            "--stats",
            "--export-trace",
            str(out_json),
        ]
    )
    assert rc == 0
    data = json.loads(out_json.read_text(encoding="utf-8"))
    assert data["halted"] is True
    assert data["profile"]["cpi_breakdown"]["minstret"] > 0
    assert len(data["pipe_trace"]) > 0
