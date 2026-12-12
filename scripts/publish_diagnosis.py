"""Scan the dated ledger, or publish a verified analysis into the local archive."""

import argparse
from datetime import date
import json
from pathlib import Path

from apps.api.services import diagnosis


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cutoff", type=date.fromisoformat, help="北京时间周日，格式 YYYY-MM-DD")
    parser.add_argument("--analysis", type=Path, help="待发布的证据和分析 JSON 文件")
    parser.add_argument("--discover", action="store_true", help="仅查看当周账本，不加载往期观点和候选")
    parser.add_argument("--keep-snapshot", action="store_true", help="修订已有周报正文，使用该期归档估值")
    parser.add_argument("--check", action="store_true", help="只校验，不发布")
    args = parser.parse_args()
    if args.discover and args.analysis:
        parser.error("--discover 只用于独立选题，不可与发布参数同用")
    if args.analysis is None:
        if args.keep_snapshot or args.check:
            parser.error("--keep-snapshot 和 --check 需配合 --analysis")
        result = diagnosis.scan_week(args.cutoff) if args.discover else diagnosis.research_context(args.cutoff)
        print(json.dumps(result, ensure_ascii=False, indent=2, default=str))
        return
    analysis = diagnosis.Analysis.model_validate_json(args.analysis.read_text(encoding="utf-8"))
    diagnosis.publish(args.cutoff, analysis, keep_snapshot=args.keep_snapshot, check_only=args.check)
    print(f"{'校验通过，未发布' if args.check else '已发布周报'} · {args.cutoff.isoformat()}")


if __name__ == "__main__":
    main()
