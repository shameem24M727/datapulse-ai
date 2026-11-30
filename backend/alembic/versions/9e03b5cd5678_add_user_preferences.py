"""add user_preferences table

Revision ID: 9e03b5cd5678
Revises: 8d92a4bc1234
Create Date: 2026-11-28 08:35:00.000000

"""
from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision = '9e03b5cd5678'
down_revision = '8d92a4bc1234'
branch_labels = None
depends_on = None

def upgrade() -> None:
    op.create_table(
        'user_preferences',
        sa.Column('id', sa.String(length=36), nullable=False),
        sa.Column('user_id', sa.String(length=36), nullable=False),
        sa.Column('theme', sa.String(length=20), server_default='dark', nullable=False),
        sa.Column('default_workspace_id', sa.String(length=36), nullable=True),
        sa.Column('default_dashboard_view', sa.String(length=50), server_default='standard', nullable=False),
        sa.Column('sidebar_collapsed', sa.Boolean(), server_default='0', nullable=False),
        sa.Column('email_notifications', sa.Boolean(), server_default='1', nullable=False),
        sa.Column('anomaly_alert_threshold', sa.String(length=20), server_default='medium', nullable=False),
        sa.Column('created_at', sa.DateTime(), nullable=False),
        sa.Column('updated_at', sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('user_id', name='uq_user_preferences_user_id'),
    )
    op.create_index(op.f('ix_user_preferences_user_id'), 'user_preferences', ['user_id'], unique=True)

def downgrade() -> None:
    op.drop_index(op.f('ix_user_preferences_user_id'), table_name='user_preferences')
    op.drop_table('user_preferences')
