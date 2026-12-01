from logging.config import fileConfig

from alembic import context
from sqlalchemy import engine_from_config, inspect, pool, text

from app.core.config import get_settings
from app.core.database import Base
import app.models  # noqa: F401 — register all SQLAlchemy models

config = context.config
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata


def get_url() -> str:
    return get_settings().database_url


def run_migrations_offline() -> None:
    context.configure(
        url=get_url(),
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        compare_type=True,
    )
    with context.begin_transaction():
        context.run_migrations()


def _preflight_legacy_check(connectable) -> None:
    """Run legacy schema detection on a separate read-only connection so Alembic's transaction commits cleanly."""
    with connectable.connect() as check_conn:
        insp = inspect(check_conn)
        existing_tables = set(insp.get_table_names())
        if "users" in existing_tables:
            user_cols = {col["name"] for col in insp.get_columns("users")}
            alembic_rows = (
                check_conn.execute(text("SELECT version_num FROM alembic_version")).fetchall()
                if "alembic_version" in existing_tables
                else []
            )
            if not alembic_rows and "phone_e164" not in user_cols:
                raise RuntimeError(
                    "Incompatible unversioned legacy 'users' table detected in target MySQL database. "
                    "Use a fresh database or archive/rename legacy tables before running 'alembic upgrade head'."
                )


def run_migrations_online() -> None:
    configuration = config.get_section(config.config_ini_section, {})
    configuration["sqlalchemy.url"] = get_url()
    connectable = engine_from_config(
        configuration,
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )
    _preflight_legacy_check(connectable)

    with connectable.connect() as connection:
        context.configure(connection=connection, target_metadata=target_metadata, compare_type=True)
        with context.begin_transaction():
            context.run_migrations()
        connection.commit()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
