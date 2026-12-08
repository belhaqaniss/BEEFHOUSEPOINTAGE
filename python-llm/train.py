import argparse
import json
from pathlib import Path
from common import MODEL, messages, validate_plan

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--data",default="data/train.jsonl")
    parser.add_argument("--output",default="models/beefhouse-lora")
    parser.add_argument("--epochs",type=float,default=3)
    parser.add_argument("--max-steps",type=int,default=-1)
    parser.add_argument("--gradient-accumulation",type=int,default=8)
    parser.add_argument("--check-data",action="store_true")
    args=parser.parse_args()
    rows=[json.loads(line) for line in Path(args.data).read_text(encoding="utf-8").splitlines() if line.strip()]
    if not rows:raise ValueError("Dataset vide")
    for row in rows:validate_plan(row["output"]);messages(row)
    print(f"{len(rows)} exemples valides")
    if args.check_data:return
    import torch
    from transformers import AutoTokenizer,AutoModelForCausalLM,Trainer,TrainingArguments
    from peft import LoraConfig,get_peft_model
    tokenizer=AutoTokenizer.from_pretrained(MODEL,trust_remote_code=False)
    tokenizer.pad_token=tokenizer.eos_token
    model=AutoModelForCausalLM.from_pretrained(MODEL,torch_dtype=torch.float32,trust_remote_code=False)
    model=get_peft_model(model,LoraConfig(r=8,lora_alpha=16,lora_dropout=0.05,target_modules=["q_proj","v_proj"],task_type="CAUSAL_LM"))
    model.config.use_cache=False
    encoded=[]
    for row in rows:
        prefix=tokenizer.apply_chat_template(messages(row),tokenize=True,add_generation_prompt=True,enable_thinking=False)
        answer=tokenizer(json.dumps(row["output"],ensure_ascii=False)+tokenizer.eos_token,add_special_tokens=False)["input_ids"]
        if len(prefix)+len(answer)>1024:raise ValueError("Exemple trop long : raccourcir plutôt que tronquer la réponse")
        encoded.append({"input_ids":prefix+answer,"attention_mask":[1]*(len(prefix)+len(answer)),"labels":[-100]*len(prefix)+answer})
    def collate(batch):
        longest=max(len(row["input_ids"]) for row in batch)
        return {key:torch.tensor([row[key]+[tokenizer.pad_token_id if key=="input_ids" else -100 if key=="labels" else 0]*(longest-len(row[key])) for row in batch]) for key in ("input_ids","attention_mask","labels")}
    trainer=Trainer(model=model,args=TrainingArguments(output_dir=args.output,num_train_epochs=args.epochs,max_steps=args.max_steps,per_device_train_batch_size=1,gradient_accumulation_steps=args.gradient_accumulation,learning_rate=2e-4,logging_steps=5,save_strategy="epoch",save_total_limit=2,report_to="none",seed=42),train_dataset=encoded,data_collator=collate)
    model.print_trainable_parameters();trainer.train();model.save_pretrained(args.output);tokenizer.save_pretrained(args.output)
    print("Adaptateur enregistré :",args.output)

if __name__=="__main__":main()
