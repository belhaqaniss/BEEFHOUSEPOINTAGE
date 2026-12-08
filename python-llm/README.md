# BEEF HOUSE local Telegram model

Python LoRA fine-tuning of `Qwen/Qwen3-0.6B`. This adapts an existing model; it does not train a neural network from zero. Model files are downloaded from Hugging Face on first use. No OpenAI key is needed in local mode.

## Install (Python 3.12)

Run inside `python-llm`:

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe make_dataset.py
.\.venv\Scripts\python.exe train.py --check-data
```

For CPU-only PyTorch, install `torch` from the official CPU index before installing requirements:

```powershell
.\.venv\Scripts\python.exe -m pip install torch --index-url https://download.pytorch.org/whl/cpu
```

## Baseline, training, evaluation

If the Hugging Face cache downloader stalls, use the verified local snapshot:

```powershell
.\.venv\Scripts\python.exe download_model.py
$env:BEEF_LLM_MODEL=(Resolve-Path models/base).Path
```

Keep `BEEF_LLM_MODEL` set for training, evaluation and serving in that shell. The downloader pins one repository revision and checks the weight file SHA-256 before marking it complete. It downloads about 1.5 GB of weights. Incomplete `.part` files are not used as model weights.

```powershell
.\.venv\Scripts\python.exe evaluate.py --limit 20
.\.venv\Scripts\python.exe train.py --max-steps 1 --gradient-accumulation 1 --output models/smoke
.\.venv\Scripts\python.exe train.py --epochs 3
.\.venv\Scripts\python.exe evaluate.py --adapter models/beefhouse-lora --limit 47
```

The starter dataset contains synthetic French examples with fictional employee names, including clarification and unsupported requests. It is intentionally small and template-generated. Add reviewed, anonymized real examples before treating its accuracy as representative. Evaluation holds out different employee names and wording. JSON validity alone does not demonstrate correct intent. Inspect wrong commands before production use. The runtime uses the live employee roster supplied by the backend, not a hardcoded employee list.

Training masks prompt tokens and learns only assistant output. It saves a LoRA adapter; base weights remain necessary. Use `--adapter models/beefhouse-lora` when serving the trained version. Without an adapter, the server uses the unmodified base model. CPU training can be slow and memory intensive. The initial implementation uses float32, not a 4-bit runtime; actual speed and memory must be measured on the target server.

## Local API

Set the same private token in Python and the Node backend. Generate it locally with `python -c "import secrets; print(secrets.token_hex(32))"`. Do not commit it.

```powershell
$env:TELEGRAM_LLM_LOCAL_TOKEN="your-local-token"
.\.venv\Scripts\python.exe serve.py --adapter models/beefhouse-lora
```

Backend `.env` on the same machine:

```dotenv
TELEGRAM_LLM_URL=http://127.0.0.1:8010/interpret
TELEGRAM_LLM_LOCAL_TOKEN=your-local-token
```

The server listens only on loopback. For production, run Python and Node on the same VPS. Restart Node after configuration; run Python as a separate service. Merely pushing code does not start this model server. Local CPU requests time out at 120 seconds in Node. Overlapping model requests receive a busy response.

The interpreter returns proposals only. The Telegram backend rechecks employee names, dates, supported commands and authorized sender IDs, then asks for confirmation before saving planning changes. It does not grant the model access to SQL, shell commands or payroll corrections. Existing bot syntax still works when AI is disabled. Messages are single-turn: if clarification is needed, resend the complete request with the missing details.

## References

- Model and chat template: https://huggingface.co/Qwen/Qwen3-0.6B
- LoRA: https://huggingface.co/docs/peft/en/package_reference/lora
- Trainer: https://huggingface.co/docs/transformers/en/main_classes/trainer
