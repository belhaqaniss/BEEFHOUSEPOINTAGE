import argparse
import json
from pathlib import Path
from common import SYSTEM
from engine import Engine

def main():
    parser=argparse.ArgumentParser();parser.add_argument("--data",default="data/eval.jsonl");parser.add_argument("--adapter");parser.add_argument("--limit",type=int,default=20);args=parser.parse_args()
    rows=[json.loads(line) for line in Path(args.data).read_text(encoding="utf-8").splitlines() if line.strip()][:args.limit]
    model=Engine(args.adapter);valid=exact=clarifications=0
    for row in rows:
        try:
            result=model.interpret(SYSTEM+"\nContexte : "+json.dumps(row["context"],ensure_ascii=False),row["input"]);valid+=1
            if row["output"]["commands"]:
                exact+=result["commands"]==row["output"]["commands"]
            else:clarifications+=not result["commands"] and bool(result["message"])
        except (ValueError,TypeError):pass
    actionable=sum(bool(row["output"]["commands"]) for row in rows)
    print(json.dumps({"examples":len(rows),"valid_json":valid,"exact_actionable":exact,"actionable_examples":actionable,"correct_non_actions":clarifications,"non_action_examples":len(rows)-actionable}))

if __name__=="__main__":main()
