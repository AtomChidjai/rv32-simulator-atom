"""Headless CLI frontend for C and assembly programs (single, multi-cycle, pipeline)."""

import argparse
import json
import sys

from .branch_predictor import VALID_BRANCH_PREDICTORS
from .elf_loader import print_section_map
from .simulator import Simulator


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Compile and run a C or assembly program in the RV32I simulator",
    )
    parser.add_argument("source", help="C or assembly source file to compile and run")
    parser.add_argument(
        "--mode",
        choices=("single", "multi", "pipe"),
        default="single",
        help="Execution engine mode (default: single)",
    )
    parser.add_argument(
        "--branch-predict",
        choices=VALID_BRANCH_PREDICTORS,
        default="nottaken",
        help="Branch predictor strategy for pipeline mode",
    )
    parser.add_argument("--trace", action="store_true", help="Print the execution trace")
    parser.add_argument("--max-cycles", type=int, default=100, help="Maximum execution clocks")
    parser.add_argument("--register", action="store_true", help="Dump registers after execution")
    parser.add_argument("--memory", action="store_true", help="Dump memory after execution")
    parser.add_argument("--stats", action="store_true", help="Print CPI, cache, and instruction mix stats")
    parser.add_argument("--export-trace", metavar="PATH", help="Export JSON execution trace to PATH")
    parser.add_argument(
        "--verbose-decode",
        "--verbose_decode",
        dest="verbose_decode",
        action="store_true",
        help="Print decoder details",
    )
    parser.add_argument(
        "--verbose-register",
        "--verbose_register",
        dest="verbose_register",
        action="store_true",
        help="Print registers after each step",
    )
    args = parser.parse_args(argv)

    sim = Simulator(
        verbose_decoder=args.verbose_decode,
        trace=args.trace,
        max_cycles=args.max_cycles,
        verbose_register=args.verbose_register,
        branch_predict=args.branch_predict,
    )

    def write_console(ch: str) -> None:
        print(ch, end="", flush=True)

    sim.on_console_write = write_console
    info = sim.load(args.source)
    print_section_map(info, file=sys.stderr)

    if args.mode == "single":
        sim.run()
    elif args.mode == "multi":
        for _ in range(args.max_cycles):
            if sim.proc.halted:
                break
            sim.step_clk()
    elif args.mode == "pipe":
        for _ in range(args.max_cycles):
            sim.step_pipe()
            if sim.proc.halted and sim.pipeline_state().drained:
                break

    if args.register:
        print(sim.state(), file=sys.stderr)
    if args.memory:
        print(sim.mem_dump(), file=sys.stderr)
    if args.stats:
        prof = sim.profile_stats()
        cpi = prof["cpi_breakdown"]
        print(
            f"=== Profile ({args.mode}) ===\n"
            f"  mcycle={cpi['mcycle']}  minstret={cpi['minstret']}  "
            f"CPI={cpi['cpi']:.2f}  IPC={cpi['ipc']:.2f}  "
            f"stalls={cpi['total_stalls']}  flushes={cpi['total_flushes']}\n"
            f"  I-Cache AMAT={prof['cache_amat']['icache_amat']:.2f}  "
            f"D-Cache AMAT={prof['cache_amat']['dcache_amat']:.2f}",
            file=sys.stderr,
        )
    if args.export_trace:
        with open(args.export_trace, "w", encoding="utf-8") as fh:
            json.dump(sim.export_trace(), fh, indent=2)

    return 0 if sim.proc.halted else 1


if __name__ == "__main__":
    raise SystemExit(main())
