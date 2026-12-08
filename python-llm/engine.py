import json
from pathlib import Path
from common import MODEL,decode_plan

class Engine:
    def __init__(self,adapter=None):
        import torch
        from transformers import AutoTokenizer,AutoModelForCausalLM
        self.torch=torch
        self.tokenizer=AutoTokenizer.from_pretrained(MODEL,trust_remote_code=False)
        self.model=AutoModelForCausalLM.from_pretrained(MODEL,torch_dtype=torch.float32,trust_remote_code=False)
        if adapter:
            if not Path(adapter,"adapter_config.json").exists():raise ValueError("Adaptateur introuvable")
            from peft import PeftModel
            self.model=PeftModel.from_pretrained(self.model,adapter)
        self.model.to("cuda" if torch.cuda.is_available() else "cpu");self.model.eval()

    def interpret(self,instructions,text):
        prompt=self.tokenizer.apply_chat_template([{"role":"system","content":instructions+"\nReturn ONLY JSON: {\"message\":\"\",\"commands\":[]}."},{"role":"user","content":text}],tokenize=False,add_generation_prompt=True,enable_thinking=False)
        inputs=self.tokenizer(prompt,return_tensors="pt").to(self.model.device)
        if inputs["input_ids"].shape[1]>4096:raise ValueError("Contexte trop long")
        with self.torch.inference_mode():
            output=self.model.generate(**inputs,max_new_tokens=512,do_sample=False,pad_token_id=self.tokenizer.eos_token_id)
        return decode_plan(self.tokenizer.decode(output[0,inputs["input_ids"].shape[1]:],skip_special_tokens=True))
