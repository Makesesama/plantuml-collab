defmodule PlantumlCollabWeb.PageController do
  use PlantumlCollabWeb, :controller

  def home(conn, _params) do
    render(conn, :home)
  end

  def new_diagram(conn, _params) do
    # Generate a new document ID
    doc_id = Nanoid.generate()
    redirect(conn, to: ~p"/diagram/#{doc_id}")
  end

  def join_diagram(conn, %{"doc_id" => doc_id}) do
    redirect(conn, to: ~p"/diagram/#{doc_id}")
  end
end
