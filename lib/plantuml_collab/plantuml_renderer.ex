defmodule PlantumlCollab.PlantUMLRenderer do
  @moduledoc """
  Renders PlantUML diagrams to SVG using the local PlantUML binary via Port.
  """
  require Logger

  @plantuml_cmd System.find_executable("plantuml") ||
                  "/etc/profiles/per-user/makussu/bin/plantuml"
  @timeout 10_000

  def render_svg(plantuml_code) do
    case execute_plantuml(plantuml_code) do
      {:ok, svg} -> {:ok, svg}
      {:error, reason} -> {:error, reason}
    end
  end

  defp execute_plantuml(code) do
    # Use printf to properly send the code to PlantUML via pipe
    # Escape single quotes for shell
    escaped_code = String.replace(code, "'", "'\\''")

    cmd = "printf '%s' '#{escaped_code}' | #{@plantuml_cmd} -tsvg -pipe -charset UTF-8"

    try do
      port = Port.open({:spawn, cmd}, [:binary, :exit_status])

      collect_output(port, [], @timeout)
    rescue
      error ->
        Logger.error("PlantUML execution error: #{inspect(error)}")
        {:error, "Failed to execute PlantUML: #{Exception.message(error)}"}
    end
  end

  defp collect_output(port, acc, timeout) do
    receive do
      {^port, {:data, data}} ->
        collect_output(port, [data | acc], timeout)

      {^port, {:exit_status, 0}} ->
        output = acc |> Enum.reverse() |> IO.iodata_to_binary()
        {:ok, output}

      {^port, {:exit_status, exit_code}} ->
        error_output = acc |> Enum.reverse() |> IO.iodata_to_binary()
        Logger.error("PlantUML failed with exit code #{exit_code}: #{error_output}")
        {:error, "Failed to render diagram: #{parse_error(error_output)}"}

      {^port, :eof} ->
        # Wait for exit status after EOF
        collect_output(port, acc, timeout)
    after
      timeout ->
        Logger.error("PlantUML timeout after #{timeout}ms")
        {:error, "Rendering timeout"}
    end
  end

  defp parse_error(output) do
    # Extract meaningful error from PlantUML output
    output
    |> String.split("\n")
    |> Enum.find("Unknown error", &String.contains?(&1, ["Error", "error"]))
    |> String.trim()
  end
end
