defmodule PlantumlCollab.Repo do
  use Ecto.Repo,
    otp_app: :plantuml_collab,
    adapter: Ecto.Adapters.Postgres
end
