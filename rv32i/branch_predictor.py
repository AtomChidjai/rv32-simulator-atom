"""Configurable static and dynamic branch predictors for the 5-stage pipeline."""

VALID_BRANCH_PREDICTORS = ("nottaken", "taken", "btfnt", "1bit", "2bit", "btb")


class BranchPredictor:
    """Predicts control-flow successors and updates dynamic tables on resolution.

    Supported modes:
    - ``nottaken``: static predict fall-through.
    - ``taken``: static predict branch/jump target.
    - ``btfnt``: backward conditional branches taken, forward not-taken; jumps taken.
    - ``1bit``: 64-entry 1-bit Branch History Table (initial state 0 = NT).
    - ``2bit``: 64-entry 2-bit saturating counter BHT (0=SNT, 1=WNT, 2=WT, 3=ST; init 1).
    - ``btb``: 64-entry Branch Target Buffer + 2-bit saturating counter (predicts taken
      only when BTB tag matches and counter >= 2).
    """

    def __init__(self, mode: str = "nottaken", entries: int = 64) -> None:
        if mode not in VALID_BRANCH_PREDICTORS:
            mode = "nottaken"
        self.mode = mode
        self.entries = entries
        self.mask = entries - 1
        self.bht_1bit: list[int] = [0] * entries
        self.bht_2bit: list[int] = [1] * entries
        self.btb_tags: list[int | None] = [None] * entries
        self.btb_targets: list[int] = [0] * entries

    def index(self, pc: int) -> int:
        return (pc >> 1) & self.mask

    def set_mode(self, mode: str) -> None:
        if mode in VALID_BRANCH_PREDICTORS:
            self.mode = mode

    def reset(self) -> None:
        self.bht_1bit = [0] * self.entries
        self.bht_2bit = [1] * self.entries
        self.btb_tags = [None] * self.entries
        self.btb_targets = [0] * self.entries

    def predict(
        self,
        pc: int,
        inst_size: int,
        inst_type: str | None,
        is_jalr: bool,
        imm: int,
        target_hint: int | None,
    ) -> int:
        fall_through = (pc + inst_size) & 0xFFFFFFFF
        is_branch = inst_type == "B-Type"
        is_jump = inst_type == "J-Type" or is_jalr

        if not is_branch and not is_jump:
            return fall_through

        if self.mode == "nottaken":
            return fall_through

        if self.mode == "taken":
            return target_hint if target_hint is not None else fall_through

        if self.mode == "btfnt":
            if is_jump:
                return target_hint if target_hint is not None else fall_through
            if imm < 0 and target_hint is not None:
                return target_hint
            return fall_through

        idx = self.index(pc)
        if self.mode == "1bit":
            if is_jump:
                return target_hint if target_hint is not None else fall_through
            if self.bht_1bit[idx] == 1 and target_hint is not None:
                return target_hint
            return fall_through

        if self.mode == "2bit":
            if is_jump:
                return target_hint if target_hint is not None else fall_through
            if self.bht_2bit[idx] >= 2 and target_hint is not None:
                return target_hint
            return fall_through

        # BTB mode: consult tag + 2-bit counter (unconditional jumps use BTB target on hit)
        if self.btb_tags[idx] == pc:
            if is_jump or self.bht_2bit[idx] >= 2:
                return self.btb_targets[idx]
        return fall_through

    def update(self, pc: int, is_branch: bool, taken: bool, target: int) -> None:
        idx = self.index(pc)
        if is_branch:
            self.bht_1bit[idx] = 1 if taken else 0
            cur = self.bht_2bit[idx]
            if taken:
                self.bht_2bit[idx] = min(3, cur + 1)
            else:
                self.bht_2bit[idx] = max(0, cur - 1)
        if taken:
            self.btb_tags[idx] = pc
            self.btb_targets[idx] = target & 0xFFFFFFFF

    def snapshot_state(self) -> dict:
        return {
            "mode": self.mode,
            "bht_1bit": list(self.bht_1bit),
            "bht_2bit": list(self.bht_2bit),
            "btb_tags": list(self.btb_tags),
            "btb_targets": list(self.btb_targets),
        }

    def restore_state(self, state: dict) -> None:
        self.mode = state["mode"]
        self.bht_1bit = list(state["bht_1bit"])
        self.bht_2bit = list(state["bht_2bit"])
        self.btb_tags = list(state["btb_tags"])
        self.btb_targets = list(state["btb_targets"])

    def summary(self) -> dict:
        active_btb = sum(1 for tag in self.btb_tags if tag is not None)
        return {
            "mode": self.mode,
            "entries": self.entries,
            "active_btb_entries": active_btb,
        }
