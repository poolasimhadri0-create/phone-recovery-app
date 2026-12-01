import json
import os

from app.core.logging import get_logger

logger = get_logger("umrn.integrations.aws")


def load_aws_secrets_into_env(secret_id: str, region: str) -> None:
    """
    Load JSON key/value secrets from AWS Secrets Manager into process environment
    during ECS/Fargate container startup without ever storing secrets in code.
    """
    if not secret_id:
        return
    try:
        import boto3

        client = boto3.client("secretsmanager", region_name=region)
        resp = client.get_secret_value(SecretId=secret_id)
        secret_str = resp.get("SecretString")
        if not secret_str:
            return
        parsed = json.loads(secret_str)
        for key, value in parsed.items():
            if key not in os.environ and isinstance(value, str):
                os.environ[key] = value
        logger.info("Loaded AWS Secrets Manager configuration.")
    except Exception as exc:
        logger.error("Failed loading AWS secret: %s", type(exc).__name__)
