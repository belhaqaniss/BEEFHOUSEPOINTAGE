import json
import os

MODEL = os.environ.get("BEEF_LLM_MODEL", "Qwen/Qwen3-0.6B")
SYSTEM = """Tu traduis un message restaurant en JSON strict avec deux champs :
message (texte de clarification, vide si compris), commands (liste de commandes).
Utilise uniquement les employés du contexte. Ne devine jamais un employé, le service,
les heures manquantes. En cas d'ambiguïté, commands=[] et pose une question.
Commandes : ajouter|modifier NOM COMPLET AAAA-MM-JJ matin|soir HHhMM HHhMM ;
supprimer NOM COMPLET AAAA-MM-JJ matin|soir ; fin 'fermeture' autorisée.
Les heures doivent être des demi-heures entre 07h et 02h le lendemain. Ne les arrondis pas.
Le service doit être précisé. Les jours seuls désignent la semaine courante.
Planning : planning salle|cuisine [semaine prochaine].
Rapports d'hier : daily_details_yesterday ou hours_yesterday.
Ne génère jamais de confirmation, de code, de SQL, de modification de pointage réel,
de finances, de comptes ou de mots de passe. Les commandes sont des propositions.
Ne complète pas une demande avec des informations qui ne sont pas dans le message.
"""

def validate_plan(value):
    if not isinstance(value, dict) or set(value) != {"message", "commands"}:
        raise ValueError("Réponse JSON invalide")
    if not isinstance(value["message"], str) or len(value["message"]) > 1500:
        raise ValueError("Message invalide")
    commands = value["commands"]
    if not isinstance(commands, list) or len(commands) > 12:
        raise ValueError("Commandes invalides")
    for command in commands:
        if not isinstance(command, str) or len(command) > 500 or "\n" in command:
            raise ValueError("Commande invalide")
        if not command.startswith(("ajouter ", "modifier ", "supprimer ", "remplacer ", "planning ")) and command not in ("daily_details_yesterday", "hours_yesterday"):
            raise ValueError("Action non autorisée")
    return value

def decode_plan(text):
    # Reject prose, incomplete output and extra actions rather than guessing JSON.
    return validate_plan(json.loads(text.strip()))

def messages(row):
    return [{"role":"system", "content":SYSTEM + "\nContexte : " + json.dumps(row["context"], ensure_ascii=False)},
            {"role":"user", "content":row["input"]}]
